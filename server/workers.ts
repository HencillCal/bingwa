import { randomUUID } from "node:crypto";

export type JobKind = "PAYMENT_RECONCILIATION" | "FULFILLMENT" | "NOTIFICATION" | "ORDER_REVIEW";
export type JobStatus = "QUEUED" | "RUNNING" | "SUCCEEDED" | "FAILED" | "MANUAL_REVIEW";

export type BackgroundJob = {
  id: number;
  kind: JobKind;
  status: JobStatus;
  dedupeKey: string;
  payload: unknown;
  attempts: number;
  maxAttempts: number;
  availableAt: Date;
  lockedAt: Date | null;
  lockToken: string | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
};

export type JobError = {
  code: string;
  message: string;
  retryable: boolean;
  manualReview?: boolean;
};

export interface JobStore {
  enqueue(input: { kind: JobKind; dedupeKey: string; payload: unknown; maxAttempts?: number }): Promise<{ job: BackgroundJob; reused: boolean }>;
  claim(now: Date, leaseMs: number): Promise<BackgroundJob | null>;
  succeed(id: number, lockToken: string): Promise<void>;
  fail(id: number, lockToken: string, error: JobError, nextAttemptAt: Date | null): Promise<void>;
  releaseExpired(now: Date, leaseMs: number): Promise<number>;
}

export class InMemoryJobStore implements JobStore {
  readonly jobs: BackgroundJob[] = [];
  private nextId = 1;

  constructor(private readonly clock: () => Date = () => new Date()) {}

  async enqueue(input: { kind: JobKind; dedupeKey: string; payload: unknown; maxAttempts?: number }) {
    const existing = this.jobs.find(job => job.kind === input.kind && job.dedupeKey === input.dedupeKey);
    if (existing) return { job: existing, reused: true };
    const job: BackgroundJob = {
      id: this.nextId++,
      kind: input.kind,
      status: "QUEUED",
      dedupeKey: input.dedupeKey,
      payload: input.payload,
      attempts: 0,
      maxAttempts: input.maxAttempts ?? 3,
      availableAt: this.clock(),
      lockedAt: null,
      lockToken: null,
      lastErrorCode: null,
      lastErrorMessage: null,
    };
    this.jobs.push(job);
    return { job, reused: false };
  }

  async claim(now: Date, leaseMs: number) {
    const job = this.jobs.find(candidate => candidate.status === "QUEUED" && candidate.availableAt <= now);
    if (!job) return null;
    job.status = "RUNNING";
    job.attempts += 1;
    job.lockedAt = new Date(now);
    job.lockToken = randomUUID();
    return job;
  }

  async succeed(id: number, lockToken: string) {
    const job = this.requireLock(id, lockToken);
    job.status = "SUCCEEDED";
    job.lockedAt = null;
    job.lockToken = null;
  }

  async fail(id: number, lockToken: string, error: JobError, nextAttemptAt: Date | null) {
    const job = this.requireLock(id, lockToken);
    job.lastErrorCode = error.code;
    job.lastErrorMessage = error.message;
    job.lockedAt = null;
    job.lockToken = null;
    if (error.manualReview || !error.retryable || job.attempts >= job.maxAttempts) {
      job.status = error.manualReview ? "MANUAL_REVIEW" : "FAILED";
      return;
    }
    job.status = "QUEUED";
    job.availableAt = nextAttemptAt ?? new Date();
  }

  async releaseExpired(now: Date, leaseMs: number) {
    const cutoff = now.getTime() - leaseMs;
    let released = 0;
    for (const job of this.jobs) {
      if (job.status === "RUNNING" && job.lockedAt && job.lockedAt.getTime() <= cutoff) {
        job.status = "QUEUED";
        job.lockedAt = null;
        job.lockToken = null;
        job.availableAt = new Date(now);
        released += 1;
      }
    }
    return released;
  }

  private requireLock(id: number, lockToken: string) {
    const job = this.jobs.find(candidate => candidate.id === id);
    if (!job || job.status !== "RUNNING" || job.lockToken !== lockToken) throw new Error("JOB_LOCK_LOST");
    return job;
  }
}

export type JobHandler = (job: BackgroundJob) => Promise<void>;

export class WorkerRunner {
  constructor(
    private readonly store: JobStore,
    private readonly handlers: Readonly<Partial<Record<JobKind, JobHandler>>>,
    private readonly options: { leaseMs?: number; baseBackoffMs?: number; maxBackoffMs?: number } = {},
  ) {}

  async runOnce(now = new Date()) {
    await this.store.releaseExpired(now, this.options.leaseMs ?? 60_000);
    const job = await this.store.claim(now, this.options.leaseMs ?? 60_000);
    if (!job) return { status: "IDLE" as const };
    const handler = this.handlers[job.kind];
    if (!handler) {
      await this.store.fail(job.id, job.lockToken!, { code: "NO_HANDLER", message: `No handler registered for ${job.kind}.`, retryable: false, manualReview: true }, null);
      return { status: "MANUAL_REVIEW" as const, job };
    }
    try {
      await handler(job);
      await this.store.succeed(job.id, job.lockToken!);
      return { status: "SUCCEEDED" as const, job };
    } catch (error) {
      const classified = classifyJobError(error);
      const backoff = Math.min(this.options.maxBackoffMs ?? 300_000, (this.options.baseBackoffMs ?? 1_000) * (2 ** Math.max(0, job.attempts - 1)));
      const nextAttemptAt = classified.retryable ? new Date(now.getTime() + backoff) : null;
      await this.store.fail(job.id, job.lockToken!, classified, nextAttemptAt);
      return { status: classified.manualReview ? "MANUAL_REVIEW" as const : classified.retryable && job.attempts < job.maxAttempts ? "RETRY_SCHEDULED" as const : "FAILED" as const, job, error: classified };
    }
  }
}

export type Phase9HandlerDependencies = {
  reconcilePayments: (payload: unknown) => Promise<void>;
  reconcileFulfillment: (payload: unknown) => Promise<void>;
  reviewOrder: (payload: unknown) => Promise<void>;
  notify: (job: BackgroundJob) => Promise<void>;
};

export function createPhase9Runner(store: JobStore, dependencies: Phase9HandlerDependencies, options?: ConstructorParameters<typeof WorkerRunner>[2]) {
  return new WorkerRunner(store, {
    PAYMENT_RECONCILIATION: job => dependencies.reconcilePayments(job.payload),
    FULFILLMENT: job => dependencies.reconcileFulfillment(job.payload),
    ORDER_REVIEW: job => dependencies.reviewOrder(job.payload),
    NOTIFICATION: dependencies.notify,
  }, options);
}

export class WorkerScheduler {
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(private readonly runner: WorkerRunner, private readonly intervalMs = 5_000) {}

  async tick(now = new Date()) {
    if (this.running) return { status: "SKIPPED_OVERLAP" as const };
    this.running = true;
    try { return await this.runner.runOnce(now); } finally { this.running = false; }
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => { void this.tick(); }, this.intervalMs);
  }

  stop() {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
  }
}

export function classifyJobError(error: unknown): JobError {
  if (typeof error === "object" && error !== null && "code" in error && "retryable" in error) {
    const candidate = error as Partial<JobError>;
    return { code: candidate.code ?? "JOB_ERROR", message: candidate.message ?? "Background job failed.", retryable: Boolean(candidate.retryable), manualReview: candidate.manualReview };
  }
  const message = error instanceof Error ? error.message : "Background job failed.";
  const ambiguous = /ambiguous|unknown|duplicate delivery|status unavailable/i.test(message);
  const retryable = /timeout|temporar|rate limit|429|503|connection/i.test(message);
  return { code: ambiguous ? "AMBIGUOUS_PROVIDER_RESULT" : retryable ? "RETRYABLE_JOB_ERROR" : "JOB_ERROR", message, retryable: retryable && !ambiguous, manualReview: ambiguous };
}

export class DevelopmentNotificationSink {
  readonly events: Array<{ dedupeKey: string; payload: unknown }> = [];

  async handle(job: BackgroundJob) {
    if (job.kind !== "NOTIFICATION") throw new Error("NOTIFICATION_HANDLER_KIND_MISMATCH");
    if (!this.events.some(event => event.dedupeKey === job.dedupeKey)) this.events.push({ dedupeKey: job.dedupeKey, payload: job.payload });
  }
}

import { describe, expect, it } from "vitest";
import { createPhase9Runner, DevelopmentNotificationSink, InMemoryJobStore, WorkerRunner, WorkerScheduler } from "./workers";

describe("Phase 9 workers and notifications", () => {
  it("deduplicates jobs and runs an idempotent notification once", async () => {
    const store = new InMemoryJobStore();
    const sink = new DevelopmentNotificationSink();
    const first = await store.enqueue({ kind: "NOTIFICATION", dedupeKey: "order-paid-MB-1", payload: { reference: "MB-1", event: "PAID" } });
    const retry = await store.enqueue({ kind: "NOTIFICATION", dedupeKey: "order-paid-MB-1", payload: { reference: "MB-1", event: "PAID" } });
    const runner = new WorkerRunner(store, { NOTIFICATION: job => sink.handle(job) });

    expect(first.reused).toBe(false);
    expect(retry.reused).toBe(true);
    expect((await runner.runOnce()).status).toBe("SUCCEEDED");
    expect((await runner.runOnce()).status).toBe("IDLE");
    expect(sink.events).toHaveLength(1);
    expect(store.jobs[0]).toMatchObject({ status: "SUCCEEDED", attempts: 1 });
  });

  it("retries transient jobs with exponential backoff and bounded attempts", async () => {
    const now = new Date("2026-01-01T00:00:00Z");
    const store = new InMemoryJobStore(() => new Date(now));
    await store.enqueue({ kind: "FULFILLMENT", dedupeKey: "fulfillment-MB-2", payload: {}, maxAttempts: 2 });
    let calls = 0;
    const runner = new WorkerRunner(store, {
      FULFILLMENT: async () => {
        calls += 1;
        throw new Error("provider timeout");
      },
    }, { baseBackoffMs: 100, maxBackoffMs: 1_000 });
    const first = await runner.runOnce(now);
    expect(first.status).toBe("RETRY_SCHEDULED");
    expect(store.jobs[0]).toMatchObject({ status: "QUEUED", attempts: 1, lastErrorCode: "RETRYABLE_JOB_ERROR" });
    expect(store.jobs[0].availableAt.getTime()).toBe(now.getTime() + 100);
    const second = await runner.runOnce(new Date(now.getTime() + 100));
    expect(second.status).toBe("FAILED");
    expect(store.jobs[0]).toMatchObject({ status: "FAILED", attempts: 2 });
    expect(calls).toBe(2);
  });

  it("locks work and escalates ambiguous results to manual review", async () => {
    const now = new Date("2026-01-01T00:00:00Z");
    const store = new InMemoryJobStore(() => new Date(now));
    await store.enqueue({ kind: "PAYMENT_RECONCILIATION", dedupeKey: "payment-checkout-3", payload: {} });
    const runner = new WorkerRunner(store, {
      PAYMENT_RECONCILIATION: async () => { throw new Error("ambiguous provider status"); },
    });
    const result = await runner.runOnce();
    expect(result.status).toBe("MANUAL_REVIEW");
    expect(store.jobs[0]).toMatchObject({ status: "MANUAL_REVIEW", lastErrorCode: "AMBIGUOUS_PROVIDER_RESULT" });

    await store.enqueue({ kind: "ORDER_REVIEW", dedupeKey: "review-4", payload: {} });
    const claimed = await store.claim(now, 60_000);
    expect(claimed?.status).toBe("RUNNING");
    expect(await store.claim(now, 60_000)).toBeNull();
  });

  it("releases expired locks without creating a duplicate job", async () => {
    const start = new Date("2026-01-01T00:00:00Z");
    const store = new InMemoryJobStore(() => new Date(start));
    await store.enqueue({ kind: "ORDER_REVIEW", dedupeKey: "review-5", payload: {} });
    const claimed = await store.claim(start, 1_000);
    expect(claimed?.status).toBe("RUNNING");
    expect(await store.releaseExpired(new Date(start.getTime() + 1_001), 1_000)).toBe(1);
    expect(store.jobs[0]).toMatchObject({ status: "QUEUED", lockToken: null });
  });

  it("routes independent job kinds and prevents overlapping scheduler ticks", async () => {
    const store = new InMemoryJobStore();
    const calls: string[] = [];
    await store.enqueue({ kind: "PAYMENT_RECONCILIATION", dedupeKey: "payment-6", payload: {} });
    const runner = createPhase9Runner(store, {
      reconcilePayments: async () => { calls.push("payment"); },
      reconcileFulfillment: async () => { calls.push("fulfillment"); },
      reviewOrder: async () => { calls.push("review"); },
      notify: async () => { calls.push("notification"); },
    });
    const scheduler = new WorkerScheduler(runner, 60_000);
    expect((await scheduler.tick()).status).toBe("SUCCEEDED");
    expect(calls).toEqual(["payment"]);
    scheduler.stop();
  });
});

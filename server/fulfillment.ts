import { randomUUID } from "node:crypto";

export type FulfillmentCapability = {
  category: string;
  recipientRequired: boolean;
  statusLookup: boolean;
  supplierReference: boolean;
};

export type FulfillmentRequest = {
  attemptKey: string;
  orderReference: string;
  category: string;
  productValue: string;
  receivingPhone: string;
};

export type FulfillmentOutcome = {
  status: "ACCEPTED" | "DELIVERED" | "FAILED" | "PENDING" | "UNKNOWN";
  providerReference: string | null;
  supplierReference: string | null;
  errorCode: string | null;
  errorMessage: string | null;
};

export interface FulfillmentProvider {
  readonly name: string;
  readonly capabilities: readonly FulfillmentCapability[];
  submit(request: FulfillmentRequest): Promise<FulfillmentOutcome>;
  lookup(providerReference: string): Promise<FulfillmentOutcome>;
}

export class UnsupportedFulfillmentCapabilityError extends Error {
  readonly code = "UNSUPPORTED_CAPABILITY";

  constructor(category: string) {
    super(`Provider does not support ${category} fulfilment.`);
  }
}

export class MockFulfillmentProvider implements FulfillmentProvider {
  readonly name = "mock-development";
  readonly capabilities = [
    { category: "Data", recipientRequired: true, statusLookup: true, supplierReference: true },
    { category: "Minutes", recipientRequired: true, statusLookup: true, supplierReference: true },
    { category: "SMS", recipientRequired: true, statusLookup: true, supplierReference: true },
  ] as const satisfies readonly FulfillmentCapability[];

  private readonly outcomes = new Map<string, FulfillmentOutcome>();

  async submit(request: FulfillmentRequest): Promise<FulfillmentOutcome> {
    const capability = this.capabilities.find(item => item.category.toLowerCase() === request.category.toLowerCase());
    if (!capability) throw new UnsupportedFulfillmentCapabilityError(request.category);
    const existing = this.outcomes.get(request.attemptKey);
    if (existing) return existing;
    const outcome: FulfillmentOutcome = {
      status: "DELIVERED",
      providerReference: `MOCK-${randomUUID().replaceAll("-", "").slice(0, 20).toUpperCase()}`,
      supplierReference: `MOCK-SUP-${request.productValue.replace(/[^A-Za-z0-9]/g, "").toUpperCase()}`,
      errorCode: null,
      errorMessage: null,
    };
    this.outcomes.set(request.attemptKey, outcome);
    return outcome;
  }

  async lookup(providerReference: string): Promise<FulfillmentOutcome> {
    const outcome = [...this.outcomes.values()].find(item => item.providerReference === providerReference);
    return outcome ?? {
      status: "UNKNOWN",
      providerReference,
      supplierReference: null,
      errorCode: "REFERENCE_NOT_FOUND",
      errorMessage: "Mock provider has no record for this provider reference.",
    };
  }
}

export function classifyFulfillmentError(error: unknown) {
  const message = error instanceof Error ? error.message : "Unknown fulfilment provider error.";
  const retryable = /timeout|temporar|rate limit|429|503/i.test(message);
  return {
    status: retryable ? "PENDING" as const : "FAILED" as const,
    errorCode: retryable ? "RETRYABLE_PROVIDER_ERROR" : "PROVIDER_ERROR",
    errorMessage: message,
    retryable,
  };
}

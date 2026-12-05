import { z } from "zod";
import { validateUssdCode } from "@shared/ussd";

export const ussdCodeSchema = z.string().trim().max(64).superRefine((code, ctx) => {
  const problem = validateUssdCode(code);
  if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, message: problem });
});

export const sellerPackageInput = z.object({
  category: z.string().trim().min(2).max(64),
  name: z.string().trim().min(2).max(160),
  value: z.string().trim().min(1).max(64),
  validity: z.string().trim().min(1).max(64),
  description: z.string().trim().max(500).nullable(),
  priceKes: z.number().int().min(1).max(100000),
  available: z.boolean(),
  ussdCode: ussdCodeSchema.nullable().optional(),
  referencePriceKes: z.number().int().min(1).max(100000).nullable().optional(),
  paymentMode: z.enum(["TILL_SIM", "ALL"]).optional(),
  executeSim: z.enum(["SIM1", "SIM2"]).optional(),
  notificationSim: z.enum(["SIM1", "SIM2"]).optional(),
  autoRetry: z.boolean().optional(),
  autoRetryMax: z.number().int().min(0).max(5).optional(),
  pointsEnabled: z.boolean().optional(),
});

export const sellerApplicationInput = z.object({
  storeName: z.string().trim().min(2).max(160),
  requestedSlug: z.string().trim().min(3).max(96).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, numbers, and single hyphens."),
  supportPhone: z.string().trim().min(9).max(16),
  notes: z.string().trim().max(1000).optional(),
});

export type SellerApplicationStatus = "pending" | "approved" | "rejected" | "suspended";
export type SellerApplicationDecision = "approved" | "rejected" | "suspended";

export const sellerApplicationTransitions: Record<SellerApplicationStatus, readonly SellerApplicationDecision[]> = {
  pending: ["approved", "rejected"],
  approved: ["suspended"],
  rejected: ["approved"],
  suspended: ["approved"],
};

export function canReviewSellerApplication(status: SellerApplicationStatus, decision: SellerApplicationDecision) {
  return sellerApplicationTransitions[status].includes(decision);
}

export function normalizeKenyanPhone(input: string) {
  const compact = input.replace(/[\s()-]/g, "");
  const digits = compact.startsWith("+") ? compact.slice(1) : compact;
  if (/^0[17]\d{8}$/.test(digits)) return `+254${digits.slice(1)}`;
  if (/^254[17]\d{8}$/.test(digits)) return `+${digits}`;
  throw new Error("Enter a valid Kenyan mobile number.");
}

export function normalizeSellerApplication(input: z.infer<typeof sellerApplicationInput>) {
  return {
    storeName: input.storeName.trim(),
    requestedSlug: input.requestedSlug.trim().toLowerCase(),
    supportPhone: normalizeKenyanPhone(input.supportPhone),
    notes: input.notes?.trim() || null,
  };
}

import { describe, expect, it } from "vitest";
import {
  BACKUP_CAPS,
  decryptBackup,
  encryptBackup,
  offerBackupKey,
  planCustomerRestore,
  planOfferRestore,
  planScheduleRestore,
  summarizeBackup,
  validateBackupPayload,
  type BackupOffer,
  type BackupPayload,
} from "./backup";

function offer(overrides: Partial<BackupOffer> = {}): BackupOffer {
  return {
    name: "250MB 24 Hours",
    category: "Data",
    value: "250MB",
    validity: "24 Hours",
    description: null,
    priceKes: 20,
    available: true,
    ussdCode: "*180*5*2*pn#",
    referencePriceKes: 25,
    paymentMode: "TILL_SIM",
    executeSim: "SIM1",
    notificationSim: "SIM1",
    autoRetry: true,
    autoRetryMax: 1,
    pointsEnabled: false,
    isTunukiwa: false,
    confirmationSmsEnabled: false,
    confirmationSmsTemplate: null,
    confirmationSmsSimSlot: null,
    schedules: [{ startTime: "06:00", endTime: "23:00" }],
    alternativeOffer: null,
    ...overrides,
  };
}

function payload(collections: BackupPayload["collections"]): BackupPayload {
  return { version: 1, exportedAt: "2026-12-13T10:00:00.000Z", collections };
}

describe("validateBackupPayload", () => {
  it("accepts a full payload and strips ids, storefront ids and unknown fields", () => {
    const result = validateBackupPayload({
      version: 1,
      exportedAt: "2026-12-13T10:00:00.000Z",
      somethingElse: true,
      collections: {
        offers: [{ ...offer(), id: 42, storefrontId: 7, productId: 9, externalKey: "b1", bogus: "x" }],
        settings: { storefrontId: 7, speedMode: "FAST", failedSms: true, failedSmsText: "Pole {bundle}", unknownSetting: 1 },
        customers: [{ id: 3, storefrontId: 7, phone: "0712 345 678", name: "Achieng", status: "ACTIVE", nickname: "Achie" }],
        schedules: [{
          id: 5, storefrontId: 7, sellerOfferId: 42, customerPhone: "0712345678", customerName: null,
          offerName: "250MB 24 Hours", offerCategory: "Data",
          scheduledFor: "2027-01-01T06:00:00.000Z", notes: null, status: "PENDING",
        }],
      },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.collections.offers?.[0]).toEqual(offer());
    expect(result.value.collections.settings).toEqual({ speedMode: "FAST", failedSms: true, failedSmsText: "Pole {bundle}" });
    expect(result.value.collections.customers).toEqual([{ phone: "+254712345678", name: "Achieng", status: "ACTIVE" }]);
    expect(result.value.collections.schedules?.[0].customerPhone).toBe("+254712345678");
    expect(JSON.stringify(result.value)).not.toContain("storefrontId");
    expect(summarizeBackup(result.value)).toEqual({ offers: 1, settings: true, customers: 1, schedules: 1 });
  });

  it("rejects token, balance, subscription, order and payment fields anywhere", () => {
    for (const collections of [
      { offers: [{ ...offer(), tokenBalance: 500 }] },
      { customers: [{ phone: "0712345678", balance: 10 }] },
      { settings: { speedMode: "FAST" }, subscriptions: [{ planCode: "TOKENS_150" }] },
      { orders: [{ reference: "MB-1" }] },
      { payments: [{ amountKes: 30 }] },
      { customers: [{ phone: "0712345678", totalSpentKes: 999, totalPurchases: 9 }] },
      { tokens: 150 },
    ]) {
      const result = validateBackupPayload(payload(collections as BackupPayload["collections"]));
      expect(result.ok).toBe(false);
    }
  });

  it("keeps a plan's paymentMode (configuration, not money state)", () => {
    const result = validateBackupPayload(payload({ offers: [offer({ paymentMode: "ALL" })] }));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.collections.offers?.[0].paymentMode).toBe("ALL");
  });

  it("enforces the collection caps", () => {
    const manyOffers = Array.from({ length: BACKUP_CAPS.offers + 1 }, (_, i) => offer({ name: `Plan ${i}` }));
    expect(validateBackupPayload(payload({ offers: manyOffers })).ok).toBe(false);
    const manyCustomers = Array.from({ length: BACKUP_CAPS.customers + 1 }, (_, i) => ({
      phone: `+2547${String(10000000 + i)}`, name: null, status: "ACTIVE" as const,
    }));
    expect(validateBackupPayload(payload({ customers: manyCustomers })).ok).toBe(false);
    const manySchedules = Array.from({ length: BACKUP_CAPS.schedules + 1 }, () => ({
      customerPhone: "+254712345678", customerName: null, offerName: "250MB 24 Hours",
      offerCategory: "Data", scheduledFor: "2027-01-01T06:00:00.000Z", notes: null,
    }));
    expect(validateBackupPayload(payload({ schedules: manySchedules })).ok).toBe(false);
    // Exactly at the cap is fine.
    expect(validateBackupPayload(payload({ offers: manyOffers.slice(0, BACKUP_CAPS.offers) })).ok).toBe(true);
  });

  it("rejects invalid items, duplicates and unsupported versions", () => {
    expect(validateBackupPayload({ version: 2, collections: { offers: [] } }).ok).toBe(false);
    expect(validateBackupPayload(payload({})).ok).toBe(false);
    expect(validateBackupPayload(payload({ offers: [offer({ priceKes: 0 })] })).ok).toBe(false);
    expect(validateBackupPayload(payload({ offers: [offer({ priceKes: 19.5 })] })).ok).toBe(false);
    expect(validateBackupPayload(payload({ offers: [offer(), offer({ name: " 250mb 24 hours " })] })).ok).toBe(false);
    // Same name in two categories can never exist in one shop.
    expect(validateBackupPayload(payload({ offers: [offer(), offer({ category: "SMS" })] })).ok).toBe(false);
    expect(validateBackupPayload(payload({
      customers: [
        { phone: "0712345678", name: null, status: "ACTIVE" },
        { phone: "+254712345678", name: null, status: "ACTIVE" },
      ],
    })).ok).toBe(false);
    expect(validateBackupPayload(payload({
      customers: [{ phone: "12345", name: null, status: "ACTIVE" }],
    })).ok).toBe(false);
    expect(validateBackupPayload(payload({
      offers: [offer({ schedules: [{ startTime: "25:00", endTime: "23:00" }] })],
    })).ok).toBe(false);
    // Settings still go through the strict settings validator.
    expect(validateBackupPayload(payload({ settings: { ussdTimeoutSeconds: 9999 } })).ok).toBe(false);
  });
});

describe("restore planning", () => {
  it("matches offers by name + category, case-insensitively", () => {
    const existing = [
      { id: 1, name: "250MB 24 Hours", category: "Data" },
      { id: 2, name: "250MB 24 Hours", category: "SMS" },
    ];
    const plan = planOfferRestore(existing, [
      offer({ priceKes: 22 }),
      offer({ name: "1GB Weekly", category: "Data" }),
    ]);
    expect(plan.update).toHaveLength(1);
    expect(plan.update[0].existing.id).toBe(1);
    expect(plan.update[0].incoming.priceKes).toBe(22);
    expect(plan.create.map(o => o.name)).toEqual(["1GB Weekly"]);
  });

  it("matches customers by canonical phone", () => {
    const existing = [{ id: 1, phone: "+254712345678" }];
    const plan = planCustomerRestore(existing, [
      { phone: "+254712345678", name: "Achieng", status: "AUTO_OFF" },
      { phone: "+254798765432", name: null, status: "ACTIVE" },
    ]);
    expect(plan.update).toHaveLength(1);
    expect(plan.update[0].existing.id).toBe(1);
    expect(plan.create.map(c => c.phone)).toEqual(["+254798765432"]);
  });

  it("inserts schedules only for known offers, future times, non-blacklisted, non-duplicates", () => {
    const now = new Date("2026-12-13T10:00:00.000Z");
    const base = {
      customerPhone: "+254712345678", customerName: null,
      offerName: "250MB 24 Hours", offerCategory: "Data", notes: null,
    };
    const good = { ...base, scheduledFor: "2026-12-14T06:00:00.000Z" };
    const plan = planScheduleRestore(
      [
        good,
        { ...good }, // duplicate inside the file
        { ...base, offerName: "Gone Plan", scheduledFor: "2026-12-14T06:00:00.000Z" },
        { ...base, scheduledFor: "2026-12-01T06:00:00.000Z" }, // past
        { ...base, customerPhone: "+254700000001", scheduledFor: "2026-12-15T06:00:00.000Z" }, // blacklisted
        { ...base, scheduledFor: "2026-12-16T06:00:00.000Z" }, // already pending in shop
      ],
      {
        offerKeys: new Set([offerBackupKey("250MB 24 Hours", "Data")]),
        pendingKeys: new Set([`+254712345678\n${offerBackupKey("250MB 24 Hours", "Data")}\n2026-12-16T06:00:00.000Z`]),
        blacklistedPhones: new Set(["+254700000001"]),
        now,
      },
    );
    expect(plan.insert).toEqual([good]);
    expect(plan.skipped.map(s => s.reason)).toEqual([
      "already-scheduled", "offer-not-found", "in-the-past", "customer-blacklisted", "already-scheduled",
    ]);
  });
});

describe("encryption envelope", () => {
  it("round-trips a payload and the file contains no plaintext", async () => {
    const original = payload({
      offers: [offer()],
      customers: [{ phone: "+254712345678", name: "Achieng", status: "ACTIVE" }],
    });
    const envelope = await encryptBackup(original, "correct horse battery");
    expect(envelope.format).toBe("bingwa-backup");
    expect(envelope.version).toBe(1);
    expect(envelope.kdf).toBe("PBKDF2-SHA256");
    expect(envelope.iterations).toBe(210000);
    const fileText = JSON.stringify(envelope);
    expect(fileText).not.toContain("Achieng");
    expect(fileText).not.toContain("250MB");
    const decrypted = await decryptBackup(fileText, "correct horse battery");
    expect(decrypted.ok).toBe(true);
    if (decrypted.ok) expect(decrypted.value).toEqual(original);
  });

  it("wrong password is a clean error", async () => {
    const envelope = await encryptBackup(payload({ offers: [offer()] }), "right-password");
    const decrypted = await decryptBackup(JSON.stringify(envelope), "wrong-password");
    expect(decrypted.ok).toBe(false);
    if (!decrypted.ok) expect(decrypted.error).toContain("Wrong password");
  });

  it("rejects short passwords, foreign files and tampered headers", async () => {
    await expect(encryptBackup(payload({ offers: [] }), "short")).rejects.toThrow(/at least 8/);
    expect((await decryptBackup("not json", "whatever-pass")).ok).toBe(false);
    expect((await decryptBackup(JSON.stringify({ format: "other", version: 1 }), "whatever-pass")).ok).toBe(false);
    const envelope = await encryptBackup(payload({ offers: [offer()] }), "right-password");
    // Downgraded KDF iterations are refused before any decryption attempt.
    expect((await decryptBackup(JSON.stringify({ ...envelope, iterations: 1000 }), "right-password")).ok).toBe(false);
    // Swapped ciphertext does not decrypt.
    const other = await encryptBackup(payload({ offers: [] }), "right-password");
    expect((await decryptBackup(JSON.stringify({ ...envelope, data: other.data }), "right-password")).ok).toBe(false);
  });
});

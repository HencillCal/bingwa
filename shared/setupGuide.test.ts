import { describe, expect, it } from "vitest";
import { computeSetupGuide } from "./setupGuide";

const base = {
  executorPaired: true,
  permissionsReported: true,
  accessibilityGranted: true as boolean | null,
  catalogueCount: 3,
  canUseUssd: true,
  c2bShortcodeSet: true,
  tillSet: true,
};

describe("computeSetupGuide (Phase 17)", () => {
  it("marks everything done when every input is satisfied", () => {
    const guide = computeSetupGuide(base);
    expect(guide.totalCount).toBe(7);
    expect(guide.doneCount).toBe(7);
    expect(guide.allDone).toBe(true);
    expect(guide.steps.every(step => step.status === "done")).toBe(true);
  });

  it("marks missing pieces todo and links each step to the page that fixes it", () => {
    const guide = computeSetupGuide({ ...base, executorPaired: false, catalogueCount: 0, canUseUssd: false, tillSet: false, c2bShortcodeSet: false });
    const byKey = new Map(guide.steps.map(step => [step.key, step]));
    expect(byKey.get("executor-paired")?.status).toBe("todo");
    expect(byKey.get("executor-paired")?.href).toBe("/seller/devices");
    expect(byKey.get("catalogue")?.status).toBe("todo");
    expect(byKey.get("catalogue")?.href).toBe("/seller/plans");
    expect(byKey.get("subscription")?.status).toBe("todo");
    expect(byKey.get("subscription")?.href).toBe("/seller/subscription");
    expect(byKey.get("till")?.status).toBe("todo");
    expect(byKey.get("c2b-shortcode")?.status).toBe("todo");
    expect(byKey.get("till")?.href).toBe("/seller/till");
    expect(guide.allDone).toBe(false);
    expect(guide.doneCount).toBe(2);
  });

  it("never guesses the accessibility step: unreported means manual, reported-off means todo", () => {
    const unreported = computeSetupGuide({ ...base, permissionsReported: false, accessibilityGranted: null });
    const unreportedStep = unreported.steps.find(step => step.key === "accessibility")!;
    expect(unreportedStep.status).toBe("manual");
    expect(unreported.steps.find(step => step.key === "permissions-reported")!.status).toBe("manual");

    const reportedOff = computeSetupGuide({ ...base, accessibilityGranted: false });
    expect(reportedOff.steps.find(step => step.key === "accessibility")!.status).toBe("todo");
    expect(reportedOff.steps.find(step => step.key === "permissions-reported")!.status).toBe("done");
  });

  it("counts a reported accessibility grant as done", () => {
    const guide = computeSetupGuide({ ...base, accessibilityGranted: true });
    expect(guide.steps.find(step => step.key === "accessibility")!.status).toBe("done");
  });
});

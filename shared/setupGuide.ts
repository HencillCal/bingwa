// Phase 17 — Support & Help + Profile (Bingwa Auto APK port).
//
// The guided-setup checklist: each step is computed from data the server
// already has, so a step is only ever "done" when the server can verify
// it. The one exception is the USSD automation service itself: the
// website cannot see Android settings until the executor phone reports
// them, so an unreported phone shows that step as "manual" (check on the
// phone) instead of done or not done — never a guess.

export type SetupGuideStepStatus = "done" | "todo" | "manual";

export type SetupGuideStep = {
  key: string;
  title: string;
  body: string;
  status: SetupGuideStepStatus;
  href: string;
};

export type SetupGuideInput = {
  /** At least one executor phone is paired and active. */
  executorPaired: boolean;
  /** Any paired phone has reported its permission states at least once. */
  permissionsReported: boolean;
  /** The last reported accessibility state: true/false, or null when no phone has reported. */
  accessibilityGranted: boolean | null;
  /** Number of offers in the shop's catalogue. */
  catalogueCount: number;
  /** The shop can dial USSD right now (active plan or token balance). */
  canUseUssd: boolean;
  /** A Daraja C2B shortcode is set on the Till page. */
  c2bShortcodeSet: boolean;
  /** A till number is set on the Till page. */
  tillSet: boolean;
};

export type SetupGuide = {
  steps: SetupGuideStep[];
  doneCount: number;
  totalCount: number;
  allDone: boolean;
};

export function computeSetupGuide(input: SetupGuideInput): SetupGuide {
  const steps: SetupGuideStep[] = [
    {
      key: "executor-paired",
      title: "Pair your executor phone",
      body: "The phone whose SIM buys bundles. Without it, no USSD can run.",
      status: input.executorPaired ? "done" : "todo",
      href: "/seller/devices",
    },
    {
      key: "accessibility",
      title: "Enable the USSD automation service",
      body: "Android Settings → Accessibility → Bingwa USSD Automation Service. The website can only confirm this after the phone reports it.",
      status: input.accessibilityGranted === true ? "done" : input.accessibilityGranted === false ? "todo" : "manual",
      href: "/seller/permissions",
    },
    {
      key: "permissions-reported",
      title: "Grant the executor permissions",
      body: "Calling, SMS, phone state and contacts, as reported by the phone itself.",
      status: input.permissionsReported ? "done" : "manual",
      href: "/seller/permissions",
    },
    {
      key: "catalogue",
      title: "Add your data plans",
      body: "Create offers or insert the default catalog of 30 offers.",
      status: input.catalogueCount > 0 ? "done" : "todo",
      href: "/seller/plans",
    },
    {
      key: "subscription",
      title: "Buy a plan or tokens",
      body: "Daily KES 20, Weekly KES 120, Monthly KES 400 — or token packs from KES 30. USSD stops when both run out.",
      status: input.canUseUssd ? "done" : "todo",
      href: "/seller/subscription",
    },
    {
      key: "till",
      title: "Set your till number",
      body: "Customers pay into this M-Pesa till before a bundle is sent.",
      status: input.tillSet ? "done" : "todo",
      href: "/seller/till",
    },
    {
      key: "c2b-shortcode",
      title: "Set your C2B shortcode",
      body: "Daraja uses this to confirm till payments and match them to orders. Without it, payments arrive as Unmatched.",
      status: input.c2bShortcodeSet ? "done" : "todo",
      href: "/seller/till",
    },
  ];
  const doneCount = steps.filter(step => step.status === "done").length;
  return { steps, doneCount, totalCount: steps.length, allDone: doneCount === steps.length };
}

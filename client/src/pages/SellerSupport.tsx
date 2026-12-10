import { useState } from "react";
import { CheckCircle2, ChevronDown, CircleHelp, ClipboardCheck, Mail, MessageCircle, Phone } from "lucide-react";
import { Link } from "wouter";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { SellerShell } from "@/components/SellerShell";
import { SellerAccessShell } from "@/components/SellerAccessShell";
import { BINGWA_SUPPORT_EMAIL, BINGWA_SUPPORT_PHONE, BINGWA_WHATSAPP_URL } from "@/lib/support";

// Support contacts are the Bingwa team's published phone, WhatsApp and
// email. There is no in-app ticket queue, so the buttons open WhatsApp,
// the phone dialler or email directly.
// Phase 29 — email opens Gmail compose over https: a mailto: link
// shows "Webpage not available / ERR_UNKNOWN_URL_SCHEME" inside the
// executor WebView. The Call button keeps tel:, which the executor's
// native WebView interceptor handles.

const WHATSAPP_URL = BINGWA_WHATSAPP_URL;
const EMAIL_URL = `https://mail.google.com/mail/?view=cm&to=${encodeURIComponent(BINGWA_SUPPORT_EMAIL)}`;
const REPORT_PROBLEM_URL = `${WHATSAPP_URL}?text=${encodeURIComponent("Hi Bingwa support, I need help with my shop: ")}`;

const FAQS: { question: string; answer: string; href?: string; linkLabel?: string }[] = [
  {
    question: "How do I buy a plan or tokens?",
    answer: "Open Subscription and pick a plan — Daily KES 20, Weekly KES 120, Monthly KES 400 — or a token pack: 150 tokens for KES 30, 300 for KES 50, 600 for KES 100. You will pay using M-Pesa.",
    href: "/seller/subscription", linkLabel: "Open Subscription",
  },
  {
    question: "What happens when my plan expires?",
    answer: "USSD stops. Quick Dial and order fulfilment are disabled until you subscribe again or buy tokens. Token packs never expire, so a token balance keeps USSD working even with no active plan.",
    href: "/seller/subscription", linkLabel: "Open Subscription",
  },
  {
    question: "How is a token used?",
    answer: "Exactly 1 token is debited per USSD order that reports DELIVERED — and 0 while a time plan is active. A failed or retried delivery never debits twice.",
    href: "/seller/subscription", linkLabel: "See your balance",
  },
  {
    question: "How do I import offers, and what is the default catalog?",
    answer: "On the Data plans page, the overflow menu has Import Offers (a JSON file) and Insert Default Catalog. The default catalog imports 29 of the 30 Bingwa Auto offers — the 30th (ts3) is rejected and reported, because its USSD code is malformed. Export downloads your offers as JSON; re-importing updates them, it never duplicates them.",
    href: "/seller/plans", linkLabel: "Open Data plans",
  },
  {
    question: "A scheduled sale says EXECUTED — was the bundle delivered?",
    answer: "No. EXECUTED means the customer was asked to pay using M-Pesa, not that the bundle was delivered. The bundle is prepared after payment is confirmed.",
    href: "/seller/scheduler", linkLabel: "Open Job Scheduler",
  },
  {
    question: "When does my customer get a confirmation SMS?",
    answer: "Only after delivery is confirmed — when the executor reports DELIVERED, or when you mark the order delivered yourself. A verified payment alone never sends it. If the executor reports the outcome as unknown, the customer gets one plain “We're checking your order” message instead — it never says the bundle arrived when it hasn't. Each message is sent at most once per order, and only while the global auto-confirmation SMS switch is on in Advanced Setup.",
    href: "/seller/advanced-setup", linkLabel: "Open Advanced Setup",
  },
  {
    question: "An order says MANUAL REVIEW — what do I do?",
    answer: "Open Orders, find the order and choose Retry fulfilment to dial the USSD code again, or Mark as delivered if you confirmed the bundle reached the customer yourself. Retrying never charges the customer again, and marking delivered never charges a token — the held token was already released when the outcome came back unknown. There is no refund action: the payment sits in your Till.",
    href: "/seller/orders", linkLabel: "Open Orders",
  },
  {
    question: "Why do my Customers include people who never bought anything?",
    answer: "Phone-book contacts synced before this change stay listed. Syncing now only fills in a missing name for someone who has already bought — it never adds new people from the phone book. Use the Purchased filter on the Customers page to see buyers only.",
    href: "/seller/customers", linkLabel: "Open Customers",
  },
  {
    question: "What does Bulk SMS cost, and is there a limit?",
    answer: "Your carrier charges per SMS, per recipient — the app does not debit USSD tokens for SMS and does not need a subscription to send. One campaign holds at most 2,000 recipients and sends in batches of 20. “Sent” means the phone handed the message to the carrier, not that the customer received it. Blacklisted customers are never sent to.",
    href: "/seller/bulk-sms", linkLabel: "Open Bulk SMS",
  },
  {
    question: "What does “Unmatched” mean on the dashboard?",
    answer: "An M-Pesa payment arrived with no matching order — wrong amount, unknown phone, or a payment number that is not set correctly. Check your payment number on the Till page.",
    href: "/seller/till", linkLabel: "Open Till & payments",
  },
  {
    question: "How does Bingwa earn?",
    answer: "Bingwa earns from subscription plans and token packs. There is no separate Billing page and no commission charge on your sales.",
    href: "/seller/subscription", linkLabel: "Open Subscription",
  },
  {
    question: "Why does each permission matter?",
    answer: "Accessibility is the USSD automation itself — without it nothing dials. CALL_PHONE dials the codes, SEND_SMS sends Bulk SMS, READ_CONTACTS lets the phone fill in a missing name for a customer who has already bought — it never adds phone-book contacts to Customers. The Permissions page shows each one as the phone itself reported it, and what breaks without it.",
    href: "/seller/permissions", linkLabel: "Open Permissions",
  },
  {
    question: "I signed out — why did automation stop?",
    answer: "Signing out from the Profile page pauses automation: the executor stops claiming USSD jobs and stops sending Bulk SMS batches. Signing back in alone does not resume it — resume it explicitly from the Profile page or the dashboard banner. Scheduled sales stay scheduled; they simply do not promote while paused.",
    href: "/seller/profile", linkLabel: "Open Profile",
  },
  {
    question: "What does “Saved — not yet active in this build” mean in Advanced Setup?",
    answer: "Only the sender filter still carries that badge. Everything else in Advanced Setup works now — customer numbers are saved automatically after purchases, and Resolve Masked Numbers, Welcome SMS, the global auto-confirmation SMS, Remote Control and Cloud Sync all do what their descriptions say.",
    href: "/seller/advanced-setup", linkLabel: "Open Advanced Setup",
  },
];

export default function SellerSupport() {
  const auth = useAuth();
  const isSeller = auth.user?.role === "seller" || auth.user?.role === "admin";
  const setupGuideQuery = trpc.seller.profile.setupGuide.useQuery(undefined, { enabled: isSeller });
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  if (!auth.isAuthenticated) return <SellerAccessShell title="Sign in for support" body="Support & Help is part of your seller workspace — sign in to see the setup guide and FAQs." action="Sign in" onAction={() => { window.location.href = "/login"; }} secondary={{ label: "Create an account", href: "/signup" }} />;
  if (!isSeller) return <SellerAccessShell title="Seller access required" body="Complete seller onboarding before opening Support & Help." action="Open seller onboarding" onAction={() => { window.location.href = "/seller"; }} />;

  const guide = setupGuideQuery.data;

  return <SellerShell title="Support & Help" subtitle="Answers written from how Bingwa actually works, a setup guide that checks your shop for real, and a direct line to the team.">
    <div className="grid gap-6 lg:grid-cols-[1fr_0.85fr]">
      <div className="grid content-start gap-6">
        <section className="rounded-3xl border border-[#dfe9e2] bg-white p-6 shadow-sm sm:p-8">
          <h2 className="inline-flex items-center gap-2 text-lg font-bold"><CircleHelp className="size-5 text-[#0aa468]" /> Frequently asked questions</h2>
          <ul className="mt-4 grid gap-2">
            {FAQS.map((faq, index) => {
              const open = openIndex === index;
              return <li key={faq.question} className="rounded-2xl border border-[#e4ece6]">
                <button type="button" onClick={() => setOpenIndex(open ? null : index)} aria-expanded={open} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left">
                  <span className="text-sm font-semibold">{faq.question}</span>
                  <ChevronDown className={`size-4 shrink-0 text-[#7b8a85] transition ${open ? "rotate-180" : ""}`} />
                </button>
                {open && <div className="border-t border-[#eef1ef] px-4 py-3">
                  <p className="text-sm leading-6 text-[#53635d]">{faq.answer}</p>
                  {faq.href && <Link href={faq.href} className="mt-2 inline-flex text-sm font-bold text-[#0d6b5d] underline underline-offset-4">{faq.linkLabel ?? "Open"}</Link>}
                </div>}
              </li>;
            })}
          </ul>
        </section>

        <section className="rounded-3xl border border-[#dfe9e2] bg-white p-6 shadow-sm sm:p-8">
          <h2 className="inline-flex items-center gap-2 text-lg font-bold"><ClipboardCheck className="size-5 text-[#0aa468]" /> Setup guide</h2>
          <p className="mt-2 text-sm leading-6 text-[#66736f]">Each step is checked against your shop's real state. A step that says “Check manually” cannot be verified from the website — the phone has to report it first.</p>
          {setupGuideQuery.isLoading
            ? <p className="mt-4 text-sm text-[#8a9791]">Checking your shop…</p>
            : setupGuideQuery.error
              ? <p className="mt-4 text-sm text-[#b34037]">The setup guide is unavailable: {setupGuideQuery.error.message}</p>
              : guide && <>
                <p className="mt-4 text-sm font-bold">{guide.doneCount} of {guide.totalCount} steps done</p>
                <ul className="mt-3 grid gap-2">
                  {guide.steps.map(step => <li key={step.key} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#e4ece6] px-4 py-3 text-sm">
                    <span className="flex min-w-0 items-start gap-2">
                      {step.status === "done"
                        ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-[#128a3e]" />
                        : <span className={`mt-1.5 size-2.5 shrink-0 rounded-full ${step.status === "todo" ? "bg-[#d9a441]" : "bg-[#9aa8a2]"}`} />}
                      <span className="min-w-0">
                        <span className="font-semibold">{step.title}</span>
                        <span className="block text-xs leading-5 text-[#66736f]">{step.body}</span>
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${step.status === "done" ? "bg-[#eaf6ee] text-[#0d6b5d]" : step.status === "todo" ? "bg-[#fff6e5] text-[#8a6a1d]" : "bg-[#f3f5f4] text-[#5d6f68]"}`}>
                        {step.status === "done" ? "Done" : step.status === "todo" ? "To do" : "Check manually"}
                      </span>
                      {step.status !== "done" && <Link href={step.href} className="text-xs font-bold text-[#0d6b5d] underline underline-offset-4">Fix</Link>}
                    </span>
                  </li>)}
                </ul>
              </>}
        </section>
      </div>

      <div className="grid content-start gap-6">
        <section className="rounded-3xl border border-[#dfe9e2] bg-[#f2f8f4] p-6 shadow-sm sm:p-8">
          <h2 className="inline-flex items-center gap-2 text-lg font-bold"><MessageCircle className="size-5 text-[#0aa468]" /> Talk to us</h2>
          <p className="mt-2 text-sm leading-6 text-[#53635d]">Call or WhatsApp {BINGWA_SUPPORT_PHONE}, or email {BINGWA_SUPPORT_EMAIL}. Tell us your shop name and what went wrong — a screenshot of the page helps.</p>
          <div className="mt-5 grid gap-3">
            <a href={WHATSAPP_URL} target="_blank" rel="noreferrer" className="inline-flex items-center justify-center gap-2 rounded-full bg-[#0aa468] px-5 py-3 text-sm font-bold text-white hover:bg-[#087e58]">
              <MessageCircle className="size-4" /> Chat on WhatsApp
            </a>
            <a href={REPORT_PROBLEM_URL} target="_blank" rel="noreferrer" className="inline-flex items-center justify-center gap-2 rounded-full border border-[#b9d6c4] bg-white px-5 py-3 text-sm font-bold text-[#0d6b5d] hover:bg-[#eef7f1]">
              <Phone className="size-4" /> Report a problem
            </a>
            <a href={`tel:${BINGWA_SUPPORT_PHONE}`} className="inline-flex items-center justify-center gap-2 rounded-full border border-[#b9d6c4] bg-white px-5 py-3 text-sm font-bold text-[#0d6b5d] hover:bg-[#eef7f1]">
              <Phone className="size-4" /> Call {BINGWA_SUPPORT_PHONE}
            </a>
            <a href={EMAIL_URL} target="_blank" rel="noreferrer" className="inline-flex items-center justify-center gap-2 rounded-full border border-[#b9d6c4] bg-white px-5 py-3 text-sm font-bold text-[#0d6b5d] hover:bg-[#eef7f1]">
              <Mail className="size-4" /> Email {BINGWA_SUPPORT_EMAIL}
            </a>
          </div>
          <p className="mt-4 text-xs leading-5 text-[#7b8a85]">WhatsApp opens in its own app. “Report a problem” starts the same chat with a pre-filled message. Email opens Gmail in the browser.</p>
        </section>
      </div>
    </div>
  </SellerShell>;
}

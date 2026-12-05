import { Link } from "wouter";
import { BINGWA_SUPPORT_EMAIL, BINGWA_SUPPORT_PHONE } from "@/lib/support";

function LegalLayout({ title, updated, children }: { title: string; updated: string; children: React.ReactNode }) {
  return <div className="min-h-screen bg-[#f7f9f7]">
    <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <Link href="/" className="text-sm font-semibold text-[#0d6b5d] hover:underline">← Back to Bingwa</Link>
      <h1 className="mt-4 text-3xl font-bold text-[#172321]">{title}</h1>
      <p className="mt-1 text-sm text-[#8a9791]">Last updated: {updated}</p>
      <div className="mt-6 grid gap-5 rounded-3xl border border-[#dfe9e2] bg-white p-6 text-sm leading-6 text-[#42554f] shadow-sm sm:p-8">
        {children}
      </div>
      <p className="mt-6 text-sm text-[#66736f]">
        Questions? Contact Bingwa support on <a className="font-semibold text-[#0d6b5d]" href={`tel:${BINGWA_SUPPORT_PHONE}`}>{BINGWA_SUPPORT_PHONE}</a> or <a className="font-semibold text-[#0d6b5d]" href={`mailto:${BINGWA_SUPPORT_EMAIL}`}>{BINGWA_SUPPORT_EMAIL}</a>.
      </p>
    </main>
  </div>;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return <section>
    <h2 className="text-base font-bold text-[#172321]">{title}</h2>
    <div className="mt-1 grid gap-2">{children}</div>
  </section>;
}

export function PrivacyPolicy() {
  return <LegalLayout title="Privacy Policy" updated="5 December 2026">
    <Section title="What Bingwa collects">
      <p>Bingwa collects only what it needs to run a seller&apos;s shop: account details, shop details, plan and order details, customer phone numbers entered at checkout or saved when a customer purchases a plan, and payment confirmations from M-Pesa. We do not collect or store card details, and we never ask for your M-Pesa PIN.</p>
    </Section>
    <Section title="How the information is used">
      <p>Your information is used to create and run your shop, process orders, confirm payments, deliver bundles through your paired phone, and give you support. Customer phone numbers are used to deliver the bundle they bought and, where the seller has enabled it, to send order confirmations.</p>
    </Section>
    <Section title="Payments">
      <p>Payments are made using M-Pesa. Safaricom processes the payment and sends Bingwa a confirmation with the receipt, amount and phone number. Bingwa keeps that confirmation to match the payment to the order.</p>
    </Section>
    <Section title="Sharing">
      <p>Bingwa does not sell personal information. Information is shared only with the services needed to run the shop — for example M-Pesa for payments and Google for sign-in — and only for that purpose.</p>
    </Section>
    <Section title="Your choices">
      <p>You can ask us to correct or delete your account information by contacting support. Deleting an account removes the shop from public view; order records needed for payment reconciliation may be kept for a limited period.</p>
    </Section>
  </LegalLayout>;
}

export function TermsOfService() {
  return <LegalLayout title="Terms of Service" updated="5 December 2026">
    <Section title="What Bingwa is">
      <p>Bingwa is a platform that lets independent sellers offer mobile data, minutes and SMS plans through their own shop. Each seller sets their own prices and fulfils orders using their paired phone.</p>
    </Section>
    <Section title="Seller accounts">
      <p>Sellers must give accurate shop and payment details. A seller is responsible for keeping their paired phone available, keeping their plans accurate, and honouring orders paid for by customers.</p>
    </Section>
    <Section title="Subscriptions and tokens">
      <p>Sellers buy subscriptions or token packs to run automation. A subscription gives unlimited automation while it is active; tokens are used one per delivered execution and do not expire. Bingwa earns from subscriptions and token packs only.</p>
    </Section>
    <Section title="Payments">
      <p>Customers pay using M-Pesa. Money goes to the seller&apos;s own till or paybill. An order is only treated as paid once the payment is verified; a payment prompt alone is not proof of payment.</p>
    </Section>
    <Section title="Fair use">
      <p>You must not use Bingwa to mislead customers, sell plans you cannot deliver, or send unsolicited messages. Bingwa may suspend a shop that breaks these terms or the law.</p>
    </Section>
  </LegalLayout>;
}

export function RefundPolicy() {
  return <LegalLayout title="Refund Policy" updated="5 December 2026">
    <Section title="When a refund applies">
      <p>If you paid for a plan and the bundle was not delivered after your payment was verified, contact support within 7 days with your order reference and M-Pesa receipt. We will check the payment and delivery record and, where delivery did not happen, refund you to the same M-Pesa number.</p>
    </Section>
    <Section title="Failed or cancelled payments">
      <p>If a payment failed, was cancelled, or timed out, no money is taken for that order and no refund is needed. If money was taken but the order shows as failed, contact support and we will investigate.</p>
    </Section>
    <Section title="Subscriptions and tokens">
      <p>A subscription or token pack that has not started and has not been used can be refunded on request. Once a subscription is active or tokens have been used, it is generally not refundable, except where the service was not delivered as described.</p>
    </Section>
    <Section title="How to ask for a refund">
      <p>Message support on <a className="font-semibold text-[#0d6b5d]" href={`tel:${BINGWA_SUPPORT_PHONE}`}>{BINGWA_SUPPORT_PHONE}</a> or email <a className="font-semibold text-[#0d6b5d]" href={`mailto:${BINGWA_SUPPORT_EMAIL}`}>{BINGWA_SUPPORT_EMAIL}</a> with your name, phone number, order reference, amount and M-Pesa receipt. Refund requests are reviewed within 3 working days.</p>
    </Section>
  </LegalLayout>;
}

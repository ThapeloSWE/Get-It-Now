import Link from "next/link";
import { notFound } from "next/navigation";

const legalPages = {
  privacy: {
    title: "Privacy Policy",
    summary: "How Get It Now handles personal information in accordance with POPIA.",
  },
  terms: {
    title: "Terms and Conditions",
    summary: "Marketplace, account, purchase, service, and delivery terms.",
  },
  "vendor-agreement": {
    title: "Vendor Agreement",
    summary: "Terms for vendors listing products or services on Get It Now.",
  },
  "driver-agreement": {
    title: "Driver Agreement",
    summary: "Terms for verified couriers completing assigned deliveries.",
  },
  "regional-manager-agreement": {
    title: "Regional Manager Agreement",
    summary: "Governance terms for regional oversight and agreed profit-sharing compensation.",
  },
  refund: {
    title: "Refund Policy",
    summary: "Refund, cancellation, failed-payment, stock-out, and dispute handling.",
  },
  delivery: {
    title: "Delivery Policy",
    summary: "Delivery areas, pickup, handoff, route changes, and completion evidence.",
  },
  payments: {
    title: "Payments Policy",
    summary: "Digital-only payment methods and verified server-side confirmation.",
  },
  cookie: {
    title: "Cookie Policy",
    summary: "Information about essential and preference cookies used by the platform.",
  },
  "acceptable-use": {
    title: "Acceptable Use Policy",
    summary: "Rules for lawful, secure, and non-abusive use of Get It Now.",
  },
  complaints: {
    title: "Complaints Policy",
    summary: "How users may raise and escalate service, account, or payment complaints.",
  },
  "ip-notice": {
    title: "Intellectual Property Notice",
    summary: "Rights in software, branding, content, and licensed third-party materials.",
  },
  "popia-paia": {
    title: "POPIA and PAIA Information",
    summary: "Personal-information rights and information-request access information.",
  },
} as const;

type LegalPageKey = keyof typeof legalPages;

export function generateStaticParams() {
  return Object.keys(legalPages).map((page) => ({ page }));
}

export default async function LegalPage({ params }: { params: Promise<{ page: string }> }) {
  const { page } = await params;
  if (!(page in legalPages)) notFound();
  const content = legalPages[page as LegalPageKey];

  return <main className="shell portal-shell">
    <header className="portal-header">
      <Link href="/">Get It Now</Link>
      <span>LEGAL REVIEW DRAFT</span>
    </header>
    <article className="portal-card" style={{ maxWidth: 900, margin: "24px auto" }}>
      <p className="admin-eyebrow">GET IT NOW</p>
      <h1>{content.title}</h1>
      <p>{content.summary}</p>
      <hr />
      <h2>Operating entity</h2>
      <p>Get It Now Online Logistics (Pty) Ltd operates the GET IT NOW platform. Stevens Daystar Industries (Pty) Ltd is the direct owning company.</p>
      <h2>Document status</h2>
      <p>This page is a legal-review draft. Final terms remain subject to confirmation and signing by the operating company and the relevant user party.</p>
      <h2>Scope</h2>
      <p>Use of the platform is subject to applicable South African law, verified account roles, approved payment workflows, and the operational policies published in this section.</p>
      <h2>Contact</h2>
      <p>Questions and complaints can be submitted through the <Link href="/help#contact">Help Centre</Link>.</p>
      <p>Personal information is handled only for legitimate platform operations, security, fulfilment, payment, support, legal compliance, and approved communications. POPIA subject-right requests should identify the request type and the relevant account or order.</p>
    </article>
  </main>;
}

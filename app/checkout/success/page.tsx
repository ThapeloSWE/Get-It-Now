import Link from "next/link";

export default function CheckoutSuccessPage() {
  return <main className="shell"><section className="card" style={{ maxWidth: 720, margin: "32px auto", padding: 20 }}>
    <h1>Payment status pending</h1>
    <p>We have received your checkout redirect. Final order confirmation must come from the signed payment webhook; do not treat this page alone as proof of payment.</p>
    <Link href="/">Return to marketplace</Link>
  </section></main>;
}

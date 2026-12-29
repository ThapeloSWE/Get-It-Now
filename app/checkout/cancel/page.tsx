import Link from "next/link";

export default function CheckoutCancelPage() {
  return <main className="shell"><section className="card" style={{ maxWidth: 720, margin: "32px auto", padding: 20 }}>
    <h1>Payment not completed</h1>
    <p>No successful charge is confirmed. You can return to checkout and try again.</p>
    <Link href="/checkout">Return to checkout</Link>
  </section></main>;
}

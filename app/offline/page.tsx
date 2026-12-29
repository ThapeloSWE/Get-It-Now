import Link from "next/link";

export default function OfflinePage() {
  return (
    <main className="shell" style={{ maxWidth: 560 }}>
      <section className="card" style={{ padding: 24 }}>
        <p style={{ color: "var(--brand)", fontWeight: 700 }}>GET IT</p>
        <h1>You&apos;re offline</h1>
        <p style={{ color: "var(--muted)" }}>
          Previously loaded vendor listings may still be available. Reconnect to refresh availability, get a quote, or place an order.
        </p>
        <Link href="/" style={{ color: "var(--brand)", fontWeight: 700 }}>Return to the marketplace</Link>
      </section>
    </main>
  );
}

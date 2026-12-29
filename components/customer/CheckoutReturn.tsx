"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { createSupabaseBrowserClient } from "../../lib/supabase/browser";

type PaymentStatus = "initiated" | "pending_redirect" | "paid_escrow" | "released" | "refunded" | "failed" | "cancelled";

interface PaymentVerification {
  status: PaymentStatus;
  amount_minor: number;
  currency: "ZAR";
  order_id: string | null;
  handoff_pin: string | null;
}

function isPaymentVerification(value: unknown): value is PaymentVerification {
  if (!value || typeof value !== "object") return false;
  const result = value as Partial<PaymentVerification>;
  return ["initiated", "pending_redirect", "paid_escrow", "released", "refunded", "failed", "cancelled"]
    .includes(String(result.status))
    && Number.isSafeInteger(result.amount_minor)
    && result.currency === "ZAR"
    && (result.order_id === null || typeof result.order_id === "string")
    && (result.handoff_pin === null || typeof result.handoff_pin === "string");
}

const money = (minor: number) => `R${(minor / 100).toFixed(2)}`;

export function CheckoutReturn({ reference }: { reference: string }) {
  const [payment, setPayment] = useState<PaymentVerification | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!/^[A-Za-z0-9._:-]{8,120}$/.test(reference)) {
      setError("This payment reference is invalid.");
      return;
    }

    let active = true;
    let timer: number | undefined;
    let attempts = 0;
    const poll = async () => {
      try {
        const supabase = createSupabaseBrowserClient();
        const { data: { session } } = await supabase.auth.getSession();
        if (!session?.access_token) {
          window.location.assign(`/login?next=${encodeURIComponent(`/checkout/return?reference=${reference}`)}`);
          return;
        }
        const response = await fetch(`/api/payments/verify?reference=${encodeURIComponent(reference)}`, {
          headers: { authorization: `Bearer ${session.access_token}` },
          cache: "no-store",
        });
        const body: unknown = await response.json();
        if (!response.ok) throw new Error("Payment status is temporarily unavailable.");
        if (!isPaymentVerification(body)) throw new Error("The payment service returned an invalid status.");
        if (!active) return;
        setPayment(body);
        setError("");
        if (body.status === "initiated" || body.status === "pending_redirect") {
          attempts += 1;
          if (attempts < 30) timer = window.setTimeout(() => void poll(), 2500);
        }
      } catch (reason) {
        if (!active) return;
        setError(reason instanceof Error ? reason.message : "Payment status is temporarily unavailable.");
        timer = window.setTimeout(() => void poll(), 5000);
      }
    };

    void poll();
    return () => {
      active = false;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [reference]);

  const paid = payment?.status === "paid_escrow" || payment?.status === "released";

  return <main className="shell" style={{ minHeight: "70vh", paddingTop: 32, paddingBottom: 32 }}>
    <section className="card" style={{ maxWidth: 620, margin: "0 auto", padding: 24 }}>
      <p style={{ color: "#B91C1C", fontWeight: 800, letterSpacing: ".08em" }}>SECURE CHECKOUT</p>
      <h1>{paid ? "Payment confirmed" : payment?.status === "failed" || payment?.status === "cancelled" ? "Payment not completed" : "Confirming your payment"}</h1>
      {payment && <p>Reference {reference} · {money(payment.amount_minor)}</p>}
      {paid && <>
        <p>Your payment is confirmed and the funds are held in escrow.</p>
        {payment?.handoff_pin && /^\d{4}$/.test(payment.handoff_pin)
          ? <div aria-label="Escrow handoff PIN" style={{ border: "2px solid #B91C1C", borderRadius: 12, padding: 20, margin: "20px 0", textAlign: "center" }}>
              <span style={{ display: "block", fontSize: 14 }}>4-Digit Escrow Handoff PIN</span>
              <strong style={{ display: "block", fontSize: 40, letterSpacing: ".25em" }}>{payment.handoff_pin}</strong>
            </div>
          : <p role="status">Escrow is confirmed. Your handoff PIN is available in My Orders.</p>}
      </>}
      {!paid && payment?.status === "failed" && <p role="alert">The payment provider did not confirm a successful payment. No order has been released.</p>}
      {!paid && payment?.status === "cancelled" && <p role="status">The payment was cancelled. You can return to checkout to try again.</p>}
      {!paid && (payment?.status === "initiated" || payment?.status === "pending_redirect" || !payment)
        && <p role="status">We are waiting for the signed provider confirmation. Do not retry while this status is pending.</p>}
      {error && <p role="alert">{error}</p>}
      {paid
        ? <Link href="/account">View My Orders</Link>
        : <Link href={payment?.status === "failed" || payment?.status === "cancelled" ? "/checkout" : "/"}>Continue</Link>}
    </section>
  </main>;
}

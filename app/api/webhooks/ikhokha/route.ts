import { createClient } from "@supabase/supabase-js";
import { parseIkhokhaMinorAmount, verifyIkhokhaHmac } from "../../../../lib/server/payments.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const noStore = { "cache-control": "no-store" };

export async function POST(request: Request): Promise<Response> {
  const raw = await request.text();
  const signature = request.headers.get("ik-sign")?.trim() ?? "";
  const appId = process.env.IKHOKHA_APP_ID?.trim() ?? "";
  const appSecret = process.env.IKHOKHA_APP_SECRET?.trim() ?? "";
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ?? "";
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";
  if (!appId || appSecret.length < 16 || !supabaseUrl || serviceRoleKey.length < 20
    || !verifyIkhokhaHmac(raw, signature, appSecret)) {
    return Response.json({ error: "invalid_ikhokha_signature" }, { status: 401, headers: noStore });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return Response.json({ error: "invalid_webhook" }, { status: 400, headers: noStore });
  }
  if (!payload || typeof payload !== "object") {
    return Response.json({ error: "invalid_webhook" }, { status: 400, headers: noStore });
  }
  const body = payload as Record<string, unknown>;
  const reference = typeof body.reference === "string" ? body.reference
    : typeof body.transactionReference === "string" ? body.transactionReference : "";
  const providerTxId = typeof body.transactionId === "string" ? body.transactionId
    : typeof body.paymentId === "string" ? body.paymentId : null;
  const amountMinor = parseIkhokhaMinorAmount(body.amountMinor ?? body.amountMinorCents ?? body.amount);
  if (!reference || amountMinor === null) {
    return Response.json({ error: "invalid_webhook" }, { status: 400, headers: noStore });
  }
  if (String(body.status ?? "").toLowerCase() !== "paid"
    && String(body.status ?? "").toLowerCase() !== "succeeded"
    && String(body.status ?? "").toLowerCase() !== "successful") {
    return Response.json({ received: true }, { headers: noStore });
  }

  const statusUrl = process.env.IKHOKHA_PAYMENT_STATUS_URL?.trim() || "";
  if (!providerTxId || !statusUrl) {
    return Response.json({ error: "ikhokha_status_confirmation_required" }, { status: 502, headers: noStore });
  }
  if (statusUrl) {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const statusSignature = (await import("node:crypto")).createHmac("sha256", appSecret)
      .update(timestamp + "." + providerTxId, "utf8").digest("hex");
    const statusResponse = await fetch(statusUrl.replace("{paymentId}", encodeURIComponent(providerTxId)), {
      method: "GET",
      headers: {
        "x-ikhokha-app-id": appId,
        "x-ikhokha-signature": statusSignature,
        "x-ikhokha-timestamp": timestamp,
        "cache-control": "no-cache",
      },
      cache: "no-store",
    });
    if (!statusResponse.ok) return Response.json({ error: "ikhokha_status_confirmation_failed" }, { status: 502, headers: noStore });
    let statusPayload: unknown;
    try {
      statusPayload = await statusResponse.json();
    } catch {
      return Response.json({ error: "ikhokha_status_confirmation_failed" }, { status: 502, headers: noStore });
    }
    if (!statusPayload || typeof statusPayload !== "object") {
      return Response.json({ error: "ikhokha_status_confirmation_failed" }, { status: 502, headers: noStore });
    }
    const confirmedStatus = String((statusPayload as Record<string, unknown>).status ?? "").toLowerCase();
    if (!["paid","succeeded","successful"].includes(confirmedStatus)) {
      return Response.json({ received: true }, { headers: noStore });
    }
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: attempt, error: attemptError } = await admin
    .from("payment_attempts")
    .select("order_id,amount_minor")
    .eq("provider_reference", reference)
    .eq("provider", "ikhokha")
    .maybeSingle();
  if (attemptError || !attempt || Number(attempt.amount_minor) !== amountMinor) {
    return Response.json({ error: "amount_reference_mismatch" }, { status: 409, headers: noStore });
  }
  const { data: financials, error: financialsError } = await admin
    .from("order_financials")
    .select("total_paid_minor")
    .eq("order_id", attempt.order_id)
    .single();
  if (financialsError || !financials || Number(financials.total_paid_minor) !== amountMinor) {
    return Response.json({ error: "amount_reference_mismatch" }, { status: 409, headers: noStore });
  }
  const { data, error } = await admin.rpc("confirm_payment_escrow", {
    p_reference: reference,
    p_provider_tx_id: providerTxId,
    p_raw_webhook: { amount_minor: amountMinor, currency: "ZAR", source: "ikhokha", payload: body },
  });
  if (error) return Response.json({ error: "payment_confirmation_failed" }, { status: 502, headers: noStore });
  return Response.json({ confirmed: data }, { headers: noStore });
}

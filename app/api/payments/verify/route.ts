import { createClient } from "@supabase/supabase-js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface PaymentRow {
  id: string;
  reference: string;
  order_id: string | null;
  booking_id: string | null;
  amount_minor: number;
  wallet_applied_minor: number;
  currency: string;
  status: string;
}

function respond(status: number, body: Record<string, unknown>): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

export async function GET(request: Request): Promise<Response> {
  const authorization = request.headers.get("authorization") ?? "";
  const tokenMatch = /^Bearer\s+(\S+)$/i.exec(authorization);
  if (!tokenMatch?.[1]) return respond(401, { error: "unauthorized" });

  const reference = new URL(request.url).searchParams.get("reference") ?? "";
  if (!/^[A-Za-z0-9._:-]{8,120}$/.test(reference)) {
    return respond(400, { error: "invalid_reference" });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ?? "";
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";
  if (!supabaseUrl || serviceRoleKey.length < 20) {
    return respond(503, { error: "service_unavailable" });
  }

  let url: URL;
  try {
    url = new URL(supabaseUrl);
  } catch {
    return respond(503, { error: "service_unavailable" });
  }
  const admin = createClient(url.toString(), serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userResult, error: authError } = await admin.auth.getUser(tokenMatch[1]);
  if (authError || !userResult.user) return respond(401, { error: "unauthorized" });

  const { data, error } = await admin
    .from("payment_transactions")
    .select("id, reference, order_id, booking_id, amount_minor, wallet_applied_minor, currency, status, user_id")
    .eq("reference", reference)
    .single();
  if (error || !data) {
    return respond(error?.code === "PGRST116" ? 404 : 503, {
      error: error?.code === "PGRST116" ? "transaction_not_found" : "service_unavailable",
    });
  }
  if (data.user_id !== userResult.user.id) return respond(404, { error: "transaction_not_found" });

  const payment = data as unknown as PaymentRow;
  let handoffPin: string | null = null;
  if (payment.order_id && (payment.status === "paid_escrow" || payment.status === "released")) {
    const { data: pinRow, error: pinError } = await admin
      .from("order_handoff_pins")
      .select("pin")
      .eq("order_id", payment.order_id)
      .maybeSingle();
    if (pinError) return respond(503, { error: "service_unavailable" });
    handoffPin = typeof pinRow?.pin === "string" ? pinRow.pin : null;
  }

  return respond(200, {
    reference: payment.reference,
    order_id: payment.order_id,
    booking_id: payment.booking_id,
    amount_minor: payment.amount_minor,
    wallet_applied_minor: payment.wallet_applied_minor,
    currency: payment.currency,
    status: payment.status,
    handoff_pin: handoffPin,
  });
}

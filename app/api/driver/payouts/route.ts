import { z } from "zod";
import { isSameOriginSubmission } from "../../../../lib/server/early-access.ts";
import { getDriverContext, isResponse } from "../../../../lib/server/portal-access.ts";

export const dynamic = "force-dynamic";
const noStore = { "cache-control": "no-store" };
const bankSchema = z.object({
  bankName: z.string().trim().min(2).max(100),
  accountHolder: z.string().trim().min(2).max(160),
  accountNumber: z.string().regex(/^[0-9]{6,20}$/),
  branchCode: z.string().regex(/^[A-Za-z0-9 -]{3,12}$/),
  accountType: z.enum(["cheque", "savings", "transmission"]),
}).strict();
const requestSchema = z.object({
  amountMinor: z.number().int().min(5000).max(100000000),
  payoutSpeed: z.enum([
    "nedbank_eft_batch",
    "interbank_eft_batch",
    "instant_payshap_rtc",
    "instant_ozow_stitch",
    "restock_float_credit",
  ]).default("nedbank_eft_batch"),
}).strict();
const csv = (value: string | number) => `"${String(value).replace(/"/g, '""')}"`;

export async function GET(request: Request): Promise<Response> {
  try {
    const context = await getDriverContext();
    if (isResponse(context)) return context;
    const [
      { data: account, error: accountError },
      { data: payoutRequests, error: payoutError },
      { data: profile, error: profileError },
    ] = await Promise.all([
      context.supabase.from("ledger_accounts").select("id")
        .eq("owner_type", "profile").eq("profile_id", context.userId).eq("account_type", "driver_payable").maybeSingle(),
      context.supabase.from("driver_payout_requests")
        .select("id,amount_minor,gross_requested_minor,processing_fee_minor,net_disbursed_minor,payout_speed,status,created_at")
        .eq("driver_id", context.userId).order("created_at", { ascending: false }).limit(100),
      context.supabase.from("driver_profiles").select("payout_bank_details")
        .eq("profile_id", context.userId).maybeSingle(),
    ]);
    if (accountError || payoutError || profileError) return Response.json({ error: "driver_payouts_unavailable" }, { status: 503, headers: noStore });
    const { data: entries, error: entriesError } = account
      ? await context.supabase.from("ledger_entries").select("id,order_id,direction,amount_minor,entry_type,created_at")
        .eq("account_id", account.id).order("created_at", { ascending: false }).limit(500)
      : { data: [], error: null };
    if (entriesError) return Response.json({ error: "driver_ledger_unavailable" }, { status: 503, headers: noStore });
    const ledger = entries ?? [];
    const earnedMinor = ledger.reduce((sum, entry) =>
      sum + (entry.direction === "credit" ? Number(entry.amount_minor) : -Number(entry.amount_minor)), 0);
    const requestedMinor = (payoutRequests ?? [])
      .filter((request) => request.status !== "rejected")
      .reduce((sum, request) => sum + Number(request.gross_requested_minor ?? request.amount_minor), 0);
    const availableMinor = Math.max(0, earnedMinor - requestedMinor);
    if (new URL(request.url).searchParams.get("format") === "csv") {
      const lines = [
        ["date", "order_id", "entry_type", "direction", "amount_minor"].map(csv).join(","),
        ...ledger.map((entry) => [entry.created_at, entry.order_id ?? "", entry.entry_type, entry.direction, entry.amount_minor].map(csv).join(",")),
      ];
      return new Response(lines.join("\r\n"), {
        headers: { ...noStore, "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="driver-earnings.csv"' },
      });
    }
    return Response.json({
      ledger, payoutRequests: payoutRequests ?? [], earnedMinor, requestedMinor, availableMinor,
      bankDetails: profile?.payout_bank_details ?? {},
    }, { headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function PATCH(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore }); }
  const parsed = bankSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_bank_details" }, { status: 400, headers: noStore });
  try {
    const context = await getDriverContext();
    if (isResponse(context)) return context;
    const { data, error } = await context.supabase.from("driver_profiles")
      .update({ payout_bank_details: parsed.data }).eq("profile_id", context.userId)
      .select("profile_id").maybeSingle();
    if (error) return Response.json({ error: "bank_details_save_failed" }, { status: 403, headers: noStore });
    if (!data) return Response.json({ error: "verified_driver_required" }, { status: 403, headers: noStore });
    return Response.json({ saved: true }, { headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore }); }
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_payout_request" }, { status: 400, headers: noStore });
  try {
    const context = await getDriverContext();
    if (isResponse(context)) return context;
    const { data, error } = await context.supabase.rpc("request_recipient_payout", {
      p_recipient_type: "driver",
      p_gross_requested_minor: parsed.data.amountMinor,
      p_payout_speed: parsed.data.payoutSpeed,
    });
    if (error) {
      const code = error.message.match(/(verified_driver_required|bank_details_required|insufficient_available_balance|invalid_payout_request|payout_net_not_positive|payout_on_hold)/)?.[1];
      return Response.json({ error: code ?? "payout_request_failed" }, { status: code ? 409 : 503, headers: noStore });
    }
    return Response.json({ payoutRequest: data }, { status: 201, headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

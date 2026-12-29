import { z } from "zod";
import { isSameOriginSubmission } from "../../../../lib/server/early-access.ts";
import { getVendorContext, isResponse } from "../../../../lib/server/portal-access.ts";

export const dynamic = "force-dynamic";
const noStore = { "cache-control": "no-store" };
const bankSchema = z.object({
  bankName: z.string().trim().min(2).max(100),
  accountHolder: z.string().trim().min(2).max(160),
  accountNumber: z.string().regex(/^[0-9]{6,20}$/),
  branchCode: z.string().regex(/^[A-Za-z0-9 -]{3,12}$/),
  accountType: z.enum(["cheque", "savings", "transmission"]),
}).strict();
const payoutSchema = z.object({
  grossRequestedMinor: z.number().int().min(5000).max(100000000),
  payoutSpeed: z.enum([
    "nedbank_eft_batch",
    "interbank_eft_batch",
    "instant_payshap_rtc",
    "instant_ozow_stitch",
    "restock_float_credit",
  ]),
}).strict();

function csvCell(value: string | number) {
  const text = String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

export async function GET(request: Request): Promise<Response> {
  try {
    const context = await getVendorContext();
    if (isResponse(context)) return context;
    if (context.role !== "owner") return Response.json({ error: "vendor_owner_required" }, { status: 403, headers: noStore });
    const url = new URL(request.url);
    if (url.searchParams.get("bank") === "1") {
      const { data, error } = await context.supabase.rpc("get_owned_vendor_payout_bank_details", { p_vendor_id: context.vendorId });
      if (error) return Response.json({ error: "bank_details_unavailable" }, { status: 503, headers: noStore });
      return Response.json({ bankDetails: data ?? {} }, { headers: noStore });
    }

    const [{ data: rows, error: ledgerError }, { data: audit, error: auditError }, { data: requests, error: requestsError }] = await Promise.all([
      context.supabase.from("order_vendors")
        .select("id,order_id,created_at,status,orders!inner(status),order_vendor_financials!inner(item_subtotal_minor,commission_minor,vendor_share_minor,payout_tier_snapshot),order_items(quantity,line_total_minor,catalog_items(item_type,category))")
        .eq("vendor_id", context.vendorId).order("created_at", { ascending: false }).limit(200),
      context.supabase.from("vendor_audit_logs").select("id,actor_user_id,actor_role,action,metadata,created_at")
        .eq("vendor_id", context.vendorId).order("created_at", { ascending: false }).limit(100),
      context.supabase.from("vendor_payout_requests")
        .select("id,payout_speed,gross_requested_minor,processing_fee_minor,net_disbursed_minor,status,created_at")
        .eq("vendor_id", context.vendorId).order("created_at", { ascending: false }).limit(100),
    ]);
    if (ledgerError || auditError || requestsError) return Response.json({ error: "payout_ledger_unavailable" }, { status: 503, headers: noStore });
    const ledger = (rows ?? []).map((row) => {
      const financial = Array.isArray(row.order_vendor_financials) ? row.order_vendor_financials[0] : row.order_vendor_financials;
      const breakdown = { retail_minor: 0, labor_minor: 0, parts_minor: 0, callout_minor: 0 };
      for (const item of row.order_items ?? []) {
        const total = Number(item.line_total_minor);
        const catalogItem = Array.isArray(item.catalog_items) ? item.catalog_items[0] : item.catalog_items;
        if (catalogItem?.item_type === "service") breakdown.labor_minor += total;
        else breakdown.retail_minor += total;
      }
      return {
        orderId: row.order_id,
        createdAt: row.created_at,
        status: row.status,
        grossMinor: Number(financial?.item_subtotal_minor ?? 0),
        commissionMinor: Number(financial?.commission_minor ?? 0),
        netMinor: Number(financial?.vendor_share_minor ?? 0),
        payoutTier: financial?.payout_tier_snapshot ?? "",
        breakdown,
      };
    });
    const completedGross = ledger
      .filter((row) => row.status === "completed")
      .reduce((sum, row) => sum + row.netMinor, 0);
    const reservedGross = (requests ?? [])
      .filter((row) => row.status !== "rejected")
      .reduce((sum, row) => sum + Number(row.gross_requested_minor), 0);
    if (url.searchParams.get("format") === "csv") {
      const lines = [
        ["order_id", "created_at", "status", "gross_minor", "commission_minor", "net_minor", "retail_minor", "labor_minor", "parts_minor", "callout_minor"].map(csvCell).join(","),
        ...ledger.map((row) => [
          row.orderId, row.createdAt, row.status, row.grossMinor, row.commissionMinor, row.netMinor,
          row.breakdown.retail_minor, row.breakdown.labor_minor, row.breakdown.parts_minor, row.breakdown.callout_minor,
        ].map(csvCell).join(",")),
      ];
      return new Response(lines.join("\r\n"), {
        headers: {
          ...noStore,
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": 'attachment; filename="vendor-payout-statement.csv"',
        },
      });
    }
    return Response.json({
      ledger, audit: audit ?? [], payoutRequests: requests ?? [],
      earnedMinor: completedGross, reservedMinor: reservedGross,
      availableMinor: Math.max(0, completedGross - reservedGross),
    }, { headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore }); }
  const parsed = payoutSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_payout_request" }, { status: 400, headers: noStore });
  try {
    const context = await getVendorContext();
    if (isResponse(context)) return context;
    if (context.role !== "owner") return Response.json({ error: "vendor_owner_required" }, { status: 403, headers: noStore });
    const { data, error } = await context.supabase.rpc("request_recipient_payout", {
      p_recipient_type: "vendor",
      p_gross_requested_minor: parsed.data.grossRequestedMinor,
      p_payout_speed: parsed.data.payoutSpeed,
    });
    if (error) {
      const code = error.message.match(/(vendor_owner_required|bank_details_required|insufficient_available_balance|invalid_payout_request|payout_net_not_positive|payout_on_hold)/)?.[1];
      return Response.json({ error: code ?? "payout_request_failed" }, { status: code ? 409 : 503, headers: noStore });
    }
    return Response.json({ payoutRequest: data }, { status: 201, headers: noStore });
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
    const context = await getVendorContext();
    if (isResponse(context)) return context;
    if (context.role !== "owner") return Response.json({ error: "vendor_owner_required" }, { status: 403, headers: noStore });
    const { error } = await context.supabase.rpc("set_owned_vendor_payout_bank_details", {
      p_vendor_id: context.vendorId,
      p_details: parsed.data,
    });
    if (error) return Response.json({ error: "bank_details_save_failed" }, { status: 503, headers: noStore });
    return Response.json({ saved: true }, { headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

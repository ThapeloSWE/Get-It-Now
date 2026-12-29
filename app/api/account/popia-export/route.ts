import { z } from "zod";
import { isSameOriginSubmission } from "../../../../lib/server/early-access.ts";
import { getBuyerContext, isResponse } from "../../../../lib/server/portal-access.ts";

export const dynamic = "force-dynamic";
const noStore = { "cache-control": "no-store" };

function csvCell(value: unknown): string {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return `"${(text ?? "").replace(/"/g, '""')}"`;
}

export async function GET(request: Request): Promise<Response> {
  try {
    const context = await getBuyerContext();
    if (isResponse(context)) return context;
    const [
      { data: profile, error: profileError },
      { data: addresses, error: addressesError },
      { data: orders, error: ordersError },
      { data: bookings, error: bookingsError },
      { data: reviews, error: reviewsError },
    ] = await Promise.all([
      context.supabase.from("profiles").select("id,display_name,full_name,created_at,wallet_balance_minor,referral_code,low_data_mode,default_substitution_rule,cutlery_default,notification_prefs")
        .eq("id", context.userId).maybeSingle(),
      context.supabase.from("buyer_addresses").select("id,label,province,district,street_address,landmark_notes,latitude,longitude,handover_preference,is_default,created_at")
        .eq("user_id", context.userId),
      context.supabase.from("orders").select("id,status,created_at,completed_at,order_handoff_pins(pin,expires_at)")
        .eq("customer_id", context.userId).order("created_at", { ascending: false }).limit(500),
      context.supabase.from("service_bookings").select("id,vendor_id,catalog_item_id,booking_mode,scheduled_start,scheduled_end,status,deposit_minor,total_minor,intake_answers,change_order,created_at")
        .eq("buyer_id", context.userId).order("created_at", { ascending: false }).limit(500),
      context.supabase.from("order_disputes_and_reviews").select("id,order_id,booking_id,vendor_id,driver_id,store_rating,driver_rating,punctuality_rating,quality_rating,review_comment,vendor_reply,issue_type,evidence_urls,resolution_status,created_at")
        .eq("buyer_id", context.userId).order("created_at", { ascending: false }).limit(500),
    ]);
    if (profileError || addressesError || ordersError || bookingsError || reviewsError || !profile) {
      return Response.json({ error: "popia_export_unavailable" }, { status: 503, headers: noStore });
    }
    const exportData = {
      exportedAt: new Date().toISOString(),
      profile,
      addresses: addresses ?? [],
      orders: orders ?? [],
      bookings: bookings ?? [],
      reviews: reviews ?? [],
    };
    if (new URL(request.url).searchParams.get("format") === "csv") {
      const collections = [
        ["profile", [profile]],
        ["address", addresses ?? []],
        ["order", orders ?? []],
        ["booking", bookings ?? []],
        ["review", reviews ?? []],
      ] as const;
      const rows = [
        ["record_type", "record_id", "data_json"].map(csvCell).join(","),
        ...collections.flatMap(([type, records]) => records.map((record) => {
          const recordId = "id" in record ? record.id : context.userId;
          return [type, recordId, record].map(csvCell).join(",");
        })),
      ];
      return new Response(rows.join("\r\n"), {
        headers: {
          ...noStore,
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": 'attachment; filename="get-it-now-popia-export.csv"',
        },
      });
    }
    return new Response(JSON.stringify(exportData, null, 2), {
      headers: {
        ...noStore,
        "content-type": "application/json; charset=utf-8",
        "content-disposition": 'attachment; filename="get-it-now-popia-export.json"',
      },
    });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore }); }
  const parsed = z.object({ reason: z.string().trim().max(1000).nullable().optional() }).strict().safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_deletion_request" }, { status: 400, headers: noStore });
  try {
    const context = await getBuyerContext();
    if (isResponse(context)) return context;
    const { data: pending, error: pendingError } = await context.supabase.from("account_deletion_requests")
      .select("id").eq("user_id", context.userId).eq("status", "pending").maybeSingle();
    if (pendingError) return Response.json({ error: "deletion_request_unavailable" }, { status: 503, headers: noStore });
    if (pending) return Response.json({ error: "deletion_request_already_pending" }, { status: 409, headers: noStore });
    const { data, error } = await context.supabase.from("account_deletion_requests").insert({
      user_id: context.userId,
      reason: parsed.data.reason ?? "Account deletion and anonymization requested",
    }).select("id,status,requested_at").single();
    if (error) return Response.json({ error: "deletion_request_failed" }, { status: 503, headers: noStore });
    return Response.json({ request: data }, { status: 202, headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

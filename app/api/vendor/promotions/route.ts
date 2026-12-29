import { z } from "zod";
import { isSameOriginSubmission } from "../../../../lib/server/early-access.ts";
import { getVendorContext, isResponse } from "../../../../lib/server/portal-access.ts";

export const dynamic = "force-dynamic";
const noStore = { "cache-control": "no-store" };
const allowed = (role: string) => ["owner", "manager", "catalog_clerk"].includes(role);
const promoCreate = z.object({
  code: z.string().trim().min(1).max(80),
  promoType: z.enum(["percentage", "fixed", "bundle"]),
  discountValue: z.number().int().min(0).max(100000000),
  minSpendMinor: z.number().int().min(0).max(100000000).default(0),
  usageCap: z.number().int().min(1).max(1000000).nullable().optional(),
  validFrom: z.string().datetime({ offset: true }).nullable().optional(),
  validUntil: z.string().datetime({ offset: true }).nullable().optional(),
}).strict().refine((value) =>
  !value.validUntil || !value.validFrom || Date.parse(value.validUntil) > Date.parse(value.validFrom));
const patchSchema = z.object({
  resource: z.enum(["promotion", "review"]),
  id: z.string().uuid(),
  discountValue: z.number().int().min(0).max(100000000).optional(),
  minSpendMinor: z.number().int().min(0).max(100000000).optional(),
  usageCap: z.number().int().min(1).max(1000000).nullable().optional(),
  validFrom: z.string().datetime({ offset: true }).nullable().optional(),
  validUntil: z.string().datetime({ offset: true }).nullable().optional(),
  isActive: z.boolean().optional(),
  vendorReply: z.string().trim().min(1).max(2000).optional(),
  resolutionStatus: z.enum(["open", "under_review", "resolved_customer", "resolved_vendor", "closed"]).optional(),
}).strict().refine(({ id: _id, resource: _resource, ...fields }) => Object.keys(fields).length > 0);

export async function GET(request: Request): Promise<Response> {
  try {
    const context = await getVendorContext();
    if (isResponse(context)) return context;
    if (!allowed(context.role)) return Response.json({ error: "promotion_access_denied" }, { status: 403, headers: noStore });
    const resource = new URL(request.url).searchParams.get("resource");
    if (resource === "reviews") {
      const { data, error } = await context.supabase.from("order_disputes_and_reviews")
        .select("id,order_id,booking_id,buyer_id,store_rating,driver_rating,punctuality_rating,quality_rating,review_comment,vendor_reply,issue_type,evidence_urls,resolution_status,created_at")
        .eq("vendor_id", context.vendorId).order("created_at", { ascending: false }).limit(100);
      if (error) return Response.json({ error: "reviews_unavailable" }, { status: 503, headers: noStore });
      return Response.json({ reviews: data ?? [] }, { headers: noStore });
    }
    const { data, error } = await context.supabase.from("vendor_promotions")
      .select("id,code,promo_type,discount_value,min_spend_minor,usage_cap,used_count,valid_from,valid_until,is_active,created_at")
      .eq("vendor_id", context.vendorId).order("created_at", { ascending: false });
    if (error) return Response.json({ error: "promotions_unavailable" }, { status: 503, headers: noStore });
    return Response.json({ promotions: data ?? [] }, { headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore }); }
  const parsed = promoCreate.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_promotion" }, { status: 400, headers: noStore });
  try {
    const context = await getVendorContext();
    if (isResponse(context)) return context;
    if (!allowed(context.role)) return Response.json({ error: "promotion_access_denied" }, { status: 403, headers: noStore });
    const { data, error } = await context.supabase.from("vendor_promotions").insert({
      vendor_id: context.vendorId,
      code: parsed.data.code.toUpperCase(),
      promo_type: parsed.data.promoType,
      discount_value: parsed.data.discountValue,
      min_spend_minor: parsed.data.minSpendMinor,
      usage_cap: parsed.data.usageCap ?? null,
      valid_from: parsed.data.validFrom ?? null,
      valid_until: parsed.data.validUntil ?? null,
    }).select("id,code").single();
    if (error) return Response.json({ error: error.code === "23505" ? "promotion_code_exists" : "promotion_save_failed" }, { status: error.code === "23505" ? 409 : 503, headers: noStore });
    return Response.json({ promotion: data }, { status: 201, headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function PATCH(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore }); }
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_update" }, { status: 400, headers: noStore });
  try {
    const context = await getVendorContext();
    if (isResponse(context)) return context;
    if (!allowed(context.role)) return Response.json({ error: "promotion_access_denied" }, { status: 403, headers: noStore });
    if (parsed.data.resource === "review") {
      if (context.role !== "owner" && context.role !== "manager") return Response.json({ error: "review_reply_denied" }, { status: 403, headers: noStore });
      if (parsed.data.vendorReply === undefined && parsed.data.resolutionStatus === undefined) {
        return Response.json({ error: "review_reply_required" }, { status: 400, headers: noStore });
      }
      const { data, error } = await context.supabase.from("order_disputes_and_reviews").update({
        ...(parsed.data.vendorReply !== undefined && { vendor_reply: parsed.data.vendorReply }),
        ...(parsed.data.resolutionStatus !== undefined && { resolution_status: parsed.data.resolutionStatus }),
      }).eq("id", parsed.data.id).eq("vendor_id", context.vendorId).select("id").maybeSingle();
      if (error) return Response.json({ error: "review_reply_failed" }, { status: 503, headers: noStore });
      if (!data) return Response.json({ error: "review_not_found" }, { status: 404, headers: noStore });
      return Response.json({ id: data.id }, { headers: noStore });
    }
    const { id, resource: _resource, ...fields } = parsed.data;
    const { data, error } = await context.supabase.from("vendor_promotions").update({
      ...(fields.discountValue !== undefined && { discount_value: fields.discountValue }),
      ...(fields.minSpendMinor !== undefined && { min_spend_minor: fields.minSpendMinor }),
      ...(fields.usageCap !== undefined && { usage_cap: fields.usageCap }),
      ...(fields.validFrom !== undefined && { valid_from: fields.validFrom }),
      ...(fields.validUntil !== undefined && { valid_until: fields.validUntil }),
      ...(fields.isActive !== undefined && { is_active: fields.isActive }),
    }).eq("id", id).eq("vendor_id", context.vendorId).select("id").maybeSingle();
    if (error) return Response.json({ error: "promotion_update_failed" }, { status: 503, headers: noStore });
    if (!data) return Response.json({ error: "promotion_not_found" }, { status: 404, headers: noStore });
    return Response.json({ id: data.id }, { headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

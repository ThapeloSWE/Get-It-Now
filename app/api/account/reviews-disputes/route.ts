import { z } from "zod";
import { isSameOriginSubmission } from "../../../../lib/server/early-access.ts";
import { getBuyerContext, isResponse } from "../../../../lib/server/portal-access.ts";

export const dynamic = "force-dynamic";
const noStore = { "cache-control": "no-store" };
const createSchema = z.object({
  orderId: z.string().uuid().nullable().optional(),
  bookingId: z.string().uuid().nullable().optional(),
  storeRating: z.number().int().min(1).max(5).nullable().optional(),
  driverRating: z.number().int().min(1).max(5).nullable().optional(),
  punctualityRating: z.number().int().min(1).max(5).nullable().optional(),
  qualityRating: z.number().int().min(1).max(5).nullable().optional(),
  reviewComment: z.string().trim().max(4000).nullable().optional(),
  issueType: z.enum(["missing_item", "damaged_item", "late_delivery", "other"]).nullable().optional(),
  evidenceUrls: z.array(z.string().url().max(2048)).max(10).optional(),
}).strict()
  .refine((value) => Boolean(value.orderId) !== Boolean(value.bookingId))
  .refine((value) =>
    value.storeRating !== undefined || value.driverRating !== undefined || value.punctualityRating !== undefined
    || value.qualityRating !== undefined || Boolean(value.issueType) || Boolean(value.reviewComment));

export async function GET(): Promise<Response> {
  try {
    const context = await getBuyerContext();
    if (isResponse(context)) return context;
    const { data, error } = await context.supabase.from("order_disputes_and_reviews")
      .select("id,order_id,booking_id,vendor_id,driver_id,store_rating,driver_rating,punctuality_rating,quality_rating,review_comment,vendor_reply,issue_type,evidence_urls,resolution_status,created_at")
      .eq("buyer_id", context.userId).order("created_at", { ascending: false }).limit(100);
    if (error) return Response.json({ error: "reviews_unavailable" }, { status: 503, headers: noStore });
    return Response.json({ reviews: data ?? [] }, { headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore }); }
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_review_or_dispute" }, { status: 400, headers: noStore });
  try {
    const context = await getBuyerContext();
    if (isResponse(context)) return context;
    const { data, error } = await context.supabase.from("order_disputes_and_reviews").insert({
      order_id: parsed.data.orderId ?? null,
      booking_id: parsed.data.bookingId ?? null,
      buyer_id: context.userId,
      store_rating: parsed.data.storeRating ?? null,
      driver_rating: parsed.data.driverRating ?? null,
      punctuality_rating: parsed.data.punctualityRating ?? null,
      quality_rating: parsed.data.qualityRating ?? null,
      review_comment: parsed.data.reviewComment ?? null,
      issue_type: parsed.data.issueType ?? null,
      evidence_urls: parsed.data.evidenceUrls ?? [],
    }).select("id,order_id,booking_id,vendor_id,driver_id,resolution_status,created_at").single();
    if (error) {
      const code = error.message.match(/(review_order_not_owned|review_booking_not_owned|review_buyer_mismatch)/)?.[1];
      return Response.json({ error: code ?? "review_submit_failed" }, { status: code ? 403 : 503, headers: noStore });
    }
    return Response.json({ review: data }, { status: 201, headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

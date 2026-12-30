import { z } from "zod";
import { createSupabaseServerClient } from "../../../../lib/supabase/server";

export const dynamic = "force-dynamic";

const previewSchema = z.object({
  code: z.string().trim().min(1).max(80),
  itemsSubtotalMinor: z.number().int().min(0).max(100000000),
  deliveryMinor: z.number().int().min(0).max(100000000),
  rail: z.enum(["instant_eft","payshap","capitec_pay","card","wallet","bnpl","apple_pay","google_pay"]),
  vehicleClass: z.enum(["walker","bicycle","e_bike","motorbike","car","bakkie","truck"]),
}).strict();

export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try { body = await request.json(); } catch {
    return Response.json({ error: "invalid_body" }, { status: 400, headers: { "cache-control": "no-store" } });
  }
  const parsed = previewSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "invalid_coupon_request" }, { status: 400, headers: { "cache-control": "no-store" } });
  }
  try {
    const supabase = await createSupabaseServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      return Response.json({ error: "authentication_required" }, { status: 401, headers: { "cache-control": "no-store" } });
    }
    const { data, error } = await supabase.rpc("preview_coupon", {
      p_customer_id: user.id,
      p_coupon_code: parsed.data.code,
      p_items_subtotal_minor: parsed.data.itemsSubtotalMinor,
      p_delivery_minor: parsed.data.deliveryMinor,
      p_rail: parsed.data.rail,
      p_vehicle_class: parsed.data.vehicleClass,
    });
    if (error) {
      const code = error.message.match(/(global_promo_freeze|coupon_not_found_or_inactive|coupon_expired|coupon_not_started|coupon_minimum_not_met|coupon_maximum_exceeded|coupon_not_available_today|coupon_outside_time_window|coupon_payment_rail_not_allowed|coupon_vehicle_not_allowed)/)?.[1]
        ?? "coupon_preview_failed";
      return Response.json({ error: code }, { status: code==="coupon_preview_failed" ? 503 : 409, headers: { "cache-control": "no-store" } });
    }
    return Response.json(data ?? {}, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}

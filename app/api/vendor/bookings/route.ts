import { z } from "zod";
import { isSameOriginSubmission } from "../../../../lib/server/early-access.ts";
import { getBuyerContext, getVendorContext, isResponse } from "../../../../lib/server/portal-access.ts";
import { serviceBookingIntakeSchema } from "../../../../lib/services/booking-intake.ts";

export const dynamic = "force-dynamic";
const noStore = { "cache-control": "no-store" };
const createSchema = z.object({
  vendorId: z.string().uuid(),
  catalogItemId: z.string().uuid(),
  specialistId: z.string().uuid().nullable().optional(),
  bookingMode: z.enum(["on_site", "house_call"]),
  scheduledStart: z.string().datetime({ offset: true }),
  intakeAnswers: serviceBookingIntakeSchema.default({}),
}).strict();
const patchSchema = z.object({
  bookingId: z.string().uuid(),
  status: z.enum(["quoted", "confirmed", "cancelled", "no_show"]).optional(),
  totalMinor: z.number().int().min(0).max(100000000).optional(),
  changeOrder: z.record(z.string(), z.unknown()).optional(),
  pin: z.string().regex(/^[0-9]{4}$/).optional(),
  pinStage: z.enum(["start", "completion"]).optional(),
}).strict().refine((value) =>
  (value.pin === undefined) === (value.pinStage === undefined)
  && (value.pin === undefined || (value.status === undefined && value.totalMinor === undefined && value.changeOrder === undefined))
  && (value.pin !== undefined || value.status !== undefined || value.changeOrder !== undefined || value.totalMinor !== undefined),
);
const bookingRoles: readonly string[] = ["owner", "manager", "cashier_orders", "technician"];

export async function GET(): Promise<Response> {
  try {
    const context = await getVendorContext();
    if (isResponse(context)) return context;
    if (!bookingRoles.includes(context.role)) return Response.json({ error: "booking_access_denied" }, { status: 403, headers: noStore });
    const { data, error } = await context.supabase.from("service_bookings")
      .select("id,vendor_id,specialist_id,buyer_id,catalog_item_id,booking_mode,scheduled_start,scheduled_end,status,deposit_minor,total_minor,intake_answers,change_order,created_at")
      .eq("vendor_id", context.vendorId).order("scheduled_start", { ascending: true }).limit(100);
    if (error) return Response.json({ error: "booking_queue_unavailable" }, { status: 503, headers: noStore });
    return Response.json({ bookings: data ?? [] }, { headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore }); }
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_booking" }, { status: 400, headers: noStore });
  try {
    const context = await getBuyerContext();
    if (isResponse(context)) return context;
    const { data, error } = await context.supabase.rpc("create_service_booking", {
      p_vendor_id: parsed.data.vendorId,
      p_catalog_item_id: parsed.data.catalogItemId,
      p_specialist_id: parsed.data.specialistId ?? null,
      p_booking_mode: parsed.data.bookingMode,
      p_scheduled_start: parsed.data.scheduledStart,
      p_intake_answers: parsed.data.intakeAnswers,
    });
    if (error) {
      const code = error.message.match(/(vendor_unavailable|service_unavailable|booking_mode_unavailable|specialist_unavailable|booking_outside_window|booking_slot_blocked|booking_capacity_reached)/)?.[1];
      return Response.json({ error: code ?? "booking_request_failed" }, { status: code ? 409 : 503, headers: noStore });
    }
    return Response.json({ booking: data }, { status: 201, headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function PATCH(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore }); }
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_booking_update" }, { status: 400, headers: noStore });
  try {
    const context = await getVendorContext();
    if (isResponse(context)) return context;
    if (!bookingRoles.includes(context.role)) return Response.json({ error: "booking_access_denied" }, { status: 403, headers: noStore });
    if (parsed.data.pin && parsed.data.pinStage) {
      const { data, error } = await context.supabase.rpc("vendor_verify_service_booking_pin", {
        p_booking_id: parsed.data.bookingId,
        p_pin: parsed.data.pin,
        p_stage: parsed.data.pinStage,
      });
      if (error) return Response.json({ error: "booking_pin_verification_failed" }, { status: 409, headers: noStore });
      return Response.json({ status: data }, { headers: noStore });
    }

    const { data: current, error: loadError } = await context.supabase.from("service_bookings")
      .select("id,status,total_minor").eq("id", parsed.data.bookingId).eq("vendor_id", context.vendorId).maybeSingle();
    if (loadError) return Response.json({ error: "booking_load_failed" }, { status: 503, headers: noStore });
    if (!current) return Response.json({ error: "booking_not_found" }, { status: 404, headers: noStore });
    const nextStatus = parsed.data.status;
    const allowed: Record<string, string[]> = {
      requested: ["confirmed", "cancelled", "no_show"],
      quote_requested: ["quoted", "cancelled"],
      quoted: ["confirmed", "cancelled"],
      confirmed: ["cancelled", "no_show"],
      in_progress: ["no_show"],
    };
    if (nextStatus && !allowed[current.status]?.includes(nextStatus)) {
      return Response.json({ error: "invalid_booking_transition" }, { status: 409, headers: noStore });
    }
    if (nextStatus === "quoted" && parsed.data.totalMinor === undefined) {
      return Response.json({ error: "quote_price_required" }, { status: 400, headers: noStore });
    }
    const { data, error } = await context.supabase.rpc("vendor_update_service_booking", {
      p_booking_id: parsed.data.bookingId,
      p_status: nextStatus ?? null,
      p_total_minor: parsed.data.totalMinor ?? null,
      p_change_order: parsed.data.changeOrder ?? null,
    });
    if (error) {
      const code = error.message.match(/(booking_not_found|invalid_booking_transition|quote_price_required|invalid_quote_price|vendor_access_denied)/)?.[1];
      return Response.json({ error: code ?? "booking_update_failed" }, { status: code === "booking_not_found" ? 404 : code ? 409 : 503, headers: noStore });
    }
    return Response.json({ booking: data }, { headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

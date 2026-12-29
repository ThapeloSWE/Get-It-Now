import { z } from "zod";
import { isSameOriginSubmission } from "../../../../lib/server/early-access.ts";
import { getVendorContext, isResponse } from "../../../../lib/server/portal-access.ts";

export const dynamic = "force-dynamic";
const noStore = { "cache-control": "no-store" };
const settingsSchema = z.object({
  vendorType: z.enum(["retail", "service", "hybrid"]).optional(),
  operationalStatus: z.enum(["open", "paused", "closed"]).optional(),
  busyBufferMinutes: z.number().int().min(0).max(120).optional(),
  autoAcceptOrders: z.boolean().optional(),
  fulfillmentMode: z.enum(["delivery", "collection", "both"]).optional(),
  serviceDeliveryMode: z.enum(["on_site", "house_call", "both"]).optional(),
  emergencyCalloutActive: z.boolean().optional(),
  slotIntervalMinutes: z.number().int().min(1).max(1440).optional(),
  turnaroundBufferMinutes: z.number().int().min(0).max(1440).optional(),
  simultaneousCapacity: z.number().int().min(1).max(1000).optional(),
  bio: z.string().trim().max(4000).nullable().optional(),
  tagline: z.string().trim().max(160).nullable().optional(),
  landmarkDirections: z.string().trim().max(2000).nullable().optional(),
  minOrderMinor: z.number().int().min(0).max(100000000).optional(),
  packagingFeeMinor: z.number().int().min(0).max(100000000).optional(),
  vatRegistered: z.boolean().optional(),
  vatNumber: z.string().trim().max(80).nullable().optional(),
  houseCallRadiusKm: z.number().min(0).max(9999.99).optional(),
  houseCallFreeKm: z.number().min(0).max(9999.99).optional(),
  houseCallRatePerKmMinor: z.number().int().min(0).max(100000000).optional(),
  emergencySurchargeMinor: z.number().int().min(0).max(100000000).optional(),
  minLeadTimeHours: z.number().int().min(0).max(8760).optional(),
  maxAdvanceDays: z.number().int().min(1).max(3650).optional(),
  depositPercent: z.number().int().min(0).max(100).optional(),
  cancellationCutoffHours: z.number().int().min(0).max(8760).optional(),
  noshowGraceMinutes: z.number().int().min(0).max(1440).optional(),
  redoGuaranteeHours: z.number().int().min(0).max(8760).optional(),
}).strict().refine((value) => Object.keys(value).length > 0);

export async function PATCH(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) {
    return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore });
  }
  const parsed = settingsSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "invalid_vendor_settings" }, { status: 400, headers: noStore });
  }
  try {
    const context = await getVendorContext();
    if (isResponse(context)) return context;
    if (context.role !== "owner" && context.role !== "manager") {
      return Response.json({ error: "vendor_settings_access_denied" }, { status: 403, headers: noStore });
    }
    if (parsed.data.vendorType !== undefined && context.role !== "owner") {
      return Response.json({ error: "vendor_owner_required" }, { status: 403, headers: noStore });
    }
    const updates = {
      ...(parsed.data.vendorType !== undefined && { vendor_type: parsed.data.vendorType }),
      ...(parsed.data.operationalStatus !== undefined && { operational_status: parsed.data.operationalStatus }),
      ...(parsed.data.busyBufferMinutes !== undefined && { busy_buffer_minutes: parsed.data.busyBufferMinutes }),
      ...(parsed.data.autoAcceptOrders !== undefined && { auto_accept_orders: parsed.data.autoAcceptOrders }),
      ...(parsed.data.fulfillmentMode !== undefined && { fulfillment_mode: parsed.data.fulfillmentMode }),
      ...(parsed.data.serviceDeliveryMode !== undefined && { service_delivery_mode: parsed.data.serviceDeliveryMode }),
      ...(parsed.data.emergencyCalloutActive !== undefined && { emergency_callout_active: parsed.data.emergencyCalloutActive }),
      ...(parsed.data.slotIntervalMinutes !== undefined && { slot_interval_minutes: parsed.data.slotIntervalMinutes }),
      ...(parsed.data.turnaroundBufferMinutes !== undefined && { turnaround_buffer_minutes: parsed.data.turnaroundBufferMinutes }),
      ...(parsed.data.simultaneousCapacity !== undefined && { simultaneous_capacity: parsed.data.simultaneousCapacity }),
      ...(parsed.data.bio !== undefined && { bio: parsed.data.bio }),
      ...(parsed.data.tagline !== undefined && { tagline: parsed.data.tagline }),
      ...(parsed.data.landmarkDirections !== undefined && { landmark_directions: parsed.data.landmarkDirections }),
      ...(parsed.data.minOrderMinor !== undefined && { min_order_minor: parsed.data.minOrderMinor }),
      ...(parsed.data.packagingFeeMinor !== undefined && { packaging_fee_minor: parsed.data.packagingFeeMinor }),
      ...(parsed.data.vatRegistered !== undefined && { vat_registered: parsed.data.vatRegistered }),
      ...(parsed.data.vatNumber !== undefined && { vat_number: parsed.data.vatNumber }),
      ...(parsed.data.houseCallRadiusKm !== undefined && { house_call_radius_km: parsed.data.houseCallRadiusKm }),
      ...(parsed.data.houseCallFreeKm !== undefined && { house_call_free_km: parsed.data.houseCallFreeKm }),
      ...(parsed.data.houseCallRatePerKmMinor !== undefined && { house_call_rate_per_km_minor: parsed.data.houseCallRatePerKmMinor }),
      ...(parsed.data.emergencySurchargeMinor !== undefined && { emergency_surcharge_minor: parsed.data.emergencySurchargeMinor }),
      ...(parsed.data.minLeadTimeHours !== undefined && { min_lead_time_hours: parsed.data.minLeadTimeHours }),
      ...(parsed.data.maxAdvanceDays !== undefined && { max_advance_days: parsed.data.maxAdvanceDays }),
      ...(parsed.data.depositPercent !== undefined && { deposit_percent: parsed.data.depositPercent }),
      ...(parsed.data.cancellationCutoffHours !== undefined && { cancellation_cutoff_hours: parsed.data.cancellationCutoffHours }),
      ...(parsed.data.noshowGraceMinutes !== undefined && { noshow_grace_minutes: parsed.data.noshowGraceMinutes }),
      ...(parsed.data.redoGuaranteeHours !== undefined && { redo_guarantee_hours: parsed.data.redoGuaranteeHours }),
    };
    const { data, error } = await context.supabase.from("vendors")
      .update(updates)
      .eq("id", context.vendorId)
      .select("id")
      .maybeSingle();
    if (error) {
      return Response.json({ error: "vendor_settings_save_failed" }, { status: 503, headers: noStore });
    }
    if (!data) {
      return Response.json({ error: "vendor_settings_save_failed" }, { status: 403, headers: noStore });
    }
    return Response.json({ saved: true }, { headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

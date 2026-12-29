import { z } from "zod";
import { isSameOriginSubmission } from "../../../../lib/server/early-access.ts";
import { createSupabaseServerClient } from "../../../../lib/supabase/server";

export const dynamic = "force-dynamic";
const noStore = { "cache-control": "no-store" };
const settingsSchema = z.object({
  preferredZones: z.array(z.string().trim().min(1).max(120)).max(30).optional(),
  headingHomeLat: z.number().min(-90).max(90).nullable().optional(),
  headingHomeLng: z.number().min(-180).max(180).nullable().optional(),
  activeVehicleClass: z.enum(["bicycle","e_bike","motorbike","car","bakkie","truck"]).optional(),
  maxBatchOrders: z.number().int().min(1).max(3).optional(),
  autoAcceptMinMinor: z.number().int().min(0).nullable().optional(),
  lowDataMode: z.boolean().optional(),
  batterySaverGps: z.boolean().optional(),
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
    return Response.json({ error: "invalid_driver_settings" }, { status: 400, headers: noStore });
  }
  try {
    const supabase = await createSupabaseServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      return Response.json({ error: "authentication_required" }, { status: 401, headers: noStore });
    }
    const updates = {
      ...(parsed.data.preferredZones !== undefined && { preferred_zones: parsed.data.preferredZones }),
      ...(parsed.data.headingHomeLat !== undefined && { heading_home_lat: parsed.data.headingHomeLat }),
      ...(parsed.data.headingHomeLng !== undefined && { heading_home_lng: parsed.data.headingHomeLng }),
      ...(parsed.data.activeVehicleClass !== undefined && { active_vehicle_class: parsed.data.activeVehicleClass }),
      ...(parsed.data.maxBatchOrders !== undefined && { max_batch_orders: parsed.data.maxBatchOrders }),
      ...(parsed.data.autoAcceptMinMinor !== undefined && { auto_accept_min_minor: parsed.data.autoAcceptMinMinor }),
      ...(parsed.data.lowDataMode !== undefined && { low_data_mode: parsed.data.lowDataMode }),
      ...(parsed.data.batterySaverGps !== undefined && { battery_saver_gps: parsed.data.batterySaverGps }),
    };
    const { data, error } = await supabase.from("driver_profiles")
      .update(updates)
      .eq("profile_id", user.id)
      .select("profile_id")
      .maybeSingle();
    if (error) {
      return Response.json({ error: "driver_settings_save_failed" }, { status: 403, headers: noStore });
    }
    if (!data) {
      return Response.json({ error: "verified_driver_required" }, { status: 403, headers: noStore });
    }
    return Response.json({ saved: true }, { headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

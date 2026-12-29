import { z } from "zod";
import { isSameOriginSubmission } from "../../../../lib/server/early-access.ts";
import { getDriverContext, isResponse } from "../../../../lib/server/portal-access.ts";

export const dynamic = "force-dynamic";
const noStore = { "cache-control": "no-store" };
const createSchema = z.object({
  vehicleClass: z.enum(["bicycle","e_bike","motorbike","car","bakkie","truck"]),
  makeModel: z.string().trim().max(120).nullable().optional(),
  registrationPlate: z.string().trim().max(24).nullable().optional(),
  discExpiresAt: z.string().date().nullable().optional(),
}).strict();
const patchSchema = z.object({
  id: z.string().uuid(),
  vehicleClass: z.enum(["bicycle","e_bike","motorbike","car","bakkie","truck"]).optional(),
  makeModel: z.string().trim().max(120).nullable().optional(),
  registrationPlate: z.string().trim().max(24).nullable().optional(),
  discExpiresAt: z.string().date().nullable().optional(),
  isActive: z.boolean().optional(),
}).strict().refine(({ id: _id, ...fields }) => Object.keys(fields).length > 0);

export async function GET(): Promise<Response> {
  try {
    const context = await getDriverContext();
    if (isResponse(context)) return context;
    const { data, error } = await context.supabase.from("driver_vehicles")
      .select("id,vehicle_class,make_model,registration_plate,disc_expires_at,insurance_verified,is_active,created_at")
      .eq("driver_id", context.userId).order("created_at", { ascending: false });
    if (error) return Response.json({ error: "vehicles_unavailable" }, { status: 503, headers: noStore });
    return Response.json({ vehicles: data ?? [] }, { headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore }); }
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_vehicle" }, { status: 400, headers: noStore });
  try {
    const context = await getDriverContext();
    if (isResponse(context)) return context;
    const { data, error } = await context.supabase.from("driver_vehicles").insert({
      driver_id: context.userId,
      vehicle_class: parsed.data.vehicleClass,
      make_model: parsed.data.makeModel ?? null,
      registration_plate: parsed.data.registrationPlate ?? null,
      disc_expires_at: parsed.data.discExpiresAt ?? null,
      is_active: false,
    }).select("id,vehicle_class,make_model,registration_plate,disc_expires_at,insurance_verified,is_active").single();
    if (error) return Response.json({ error: "vehicle_save_failed" }, { status: 503, headers: noStore });
    return Response.json({ vehicle: data }, { status: 201, headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function PATCH(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore }); }
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_vehicle_update" }, { status: 400, headers: noStore });
  try {
    const context = await getDriverContext();
    if (isResponse(context)) return context;
    if (parsed.data.isActive) {
      const { data, error } = await context.supabase.rpc("set_driver_active_vehicle", { p_vehicle_id: parsed.data.id });
      if (error) return Response.json({ error: error.message.includes("vehicle_not_verified") ? "vehicle_not_verified" : "vehicle_activation_failed" }, { status: 409, headers: noStore });
      return Response.json({ vehicleClass: data, isActive: true }, { headers: noStore });
    }
    if (parsed.data.isActive === false) {
      const { data: active, error: activeError } = await context.supabase.from("driver_vehicles").select("id")
        .eq("id", parsed.data.id).eq("driver_id", context.userId).eq("is_active", true).maybeSingle();
      if (activeError) return Response.json({ error: "vehicle_load_failed" }, { status: 503, headers: noStore });
      if (active) return Response.json({ error: "select_another_vehicle_first" }, { status: 409, headers: noStore });
    }
    const { data, error } = await context.supabase.from("driver_vehicles").update({
      ...(parsed.data.vehicleClass !== undefined && { vehicle_class: parsed.data.vehicleClass }),
      ...(parsed.data.makeModel !== undefined && { make_model: parsed.data.makeModel }),
      ...(parsed.data.registrationPlate !== undefined && { registration_plate: parsed.data.registrationPlate }),
      ...(parsed.data.discExpiresAt !== undefined && { disc_expires_at: parsed.data.discExpiresAt }),
    }).eq("id", parsed.data.id).eq("driver_id", context.userId).select("id").maybeSingle();
    if (error) return Response.json({ error: "vehicle_update_failed" }, { status: 503, headers: noStore });
    if (!data) return Response.json({ error: "vehicle_not_found" }, { status: 404, headers: noStore });
    return Response.json({ id: data.id }, { headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

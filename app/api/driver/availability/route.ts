import { z } from "zod";
import { isSameOriginSubmission } from "../../../../lib/server/early-access.ts";
import { createSupabaseServerClient } from "../../../../lib/supabase/server";

export const dynamic = "force-dynamic";
const locationSchema = z.object({
  isOnline: z.boolean(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
}).strict();
const dutySchema = z.object({
  dutyStatus: z.enum(["break", "offline"]),
}).strict();
const schema = z.union([locationSchema, dutySchema]);

export async function PATCH(request: Request): Promise<Response> {
  const headers = { "cache-control": "no-store" };
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400, headers }); }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_details" }, { status: 400, headers });
  try {
    const supabase = await createSupabaseServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return Response.json({ error: "authentication_required" }, { status: 401, headers });
    if ("dutyStatus" in parsed.data) {
      const { data, error } = await supabase.from("driver_profiles")
        .update({ duty_status: parsed.data.dutyStatus, is_online: false })
        .eq("profile_id", user.id)
        .eq("is_verified", true)
        .select("profile_id")
        .maybeSingle();
      if (error) return Response.json({ error: "availability_update_failed" }, { status: 403, headers });
      if (!data) return Response.json({ error: "verified_driver_required" }, { status: 403, headers });
      return Response.json({ dutyStatus: parsed.data.dutyStatus, isOnline: false }, { headers });
    }

    const { data, error } = await supabase.rpc("set_driver_availability", {
      p_is_online: parsed.data.isOnline,
      p_latitude: parsed.data.latitude,
      p_longitude: parsed.data.longitude,
    });
    if (error) return Response.json({ error: "availability_update_failed" }, { status: 403, headers });
    if (data !== true) return Response.json({ error: "verified_driver_required" }, { status: 403, headers });
    return Response.json({ isOnline: parsed.data.isOnline }, { headers });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers });
  }
}

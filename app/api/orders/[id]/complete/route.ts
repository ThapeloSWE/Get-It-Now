import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { isSameOriginSubmission } from "../../../../../lib/server/early-access.ts";
import { getServerEnv } from "../../../../../lib/server/env.ts";
import { createSupabaseServerClient } from "../../../../../lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const schema = z.object({
  pin: z.string().regex(/^[0-9]{4}$/),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
}).strict();

export async function POST(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const headers = { "cache-control": "no-store" };
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers });
  const { id } = await context.params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return Response.json({ error: "invalid_order_id" }, { status: 400, headers });
  }
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400, headers }); }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_details" }, { status: 400, headers });
  try {
    const sessionClient = await createSupabaseServerClient();
    const { data: { user }, error: authError } = await sessionClient.auth.getUser();
    if (authError || !user) return Response.json({ error: "authentication_required" }, { status: 401, headers });
    const env = getServerEnv();
    const admin = createClient(env.supabaseUrl, env.serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await admin.rpc("complete_delivery_with_pin", {
      p_order_id: id,
      p_driver_id: user.id,
      p_pin: parsed.data.pin,
      p_latitude: parsed.data.latitude,
      p_longitude: parsed.data.longitude,
    });
    if (error) return Response.json({ error: "handoff_unavailable" }, { status: 503, headers });
    const outcome = data as { ok?: boolean; code?: string; attempts_remaining?: number };
    if (!outcome.ok) {
      const status = outcome.code === "invalid_pin" ? 401 : outcome.code === "pin_locked" ? 423 : 409;
      return Response.json({ error: outcome.code ?? "handoff_rejected", attempts_remaining: outcome.attempts_remaining }, { status, headers });
    }
    return Response.json({ status: "completed", orderId: id }, { headers });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers });
  }
}

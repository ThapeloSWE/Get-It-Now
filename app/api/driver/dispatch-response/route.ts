import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { isSameOriginSubmission } from "../../../../lib/server/early-access.ts";
import { getServerEnv } from "../../../../lib/server/env.ts";
import { createSupabaseServerClient } from "../../../../lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const schema = z.object({ offerId: z.string().uuid(), decision: z.enum(["accept", "decline"]) }).strict();
const noStore = { "cache-control": "no-store" };

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore }); }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_details" }, { status: 400, headers: noStore });
  try {
    const sessionClient = await createSupabaseServerClient();
    const { data: { user }, error: authError } = await sessionClient.auth.getUser();
    if (authError || !user) return Response.json({ error: "authentication_required" }, { status: 401, headers: noStore });
    const env = getServerEnv();
    const admin = createClient(env.supabaseUrl, env.serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await admin.rpc("respond_to_dispatch_offer", {
      p_offer_id: parsed.data.offerId,
      p_driver_id: user.id,
      p_accept: parsed.data.decision === "accept",
    });
    if (error) return Response.json({ error: "dispatch_unavailable" }, { status: 503, headers: noStore });
    const outcome = data as { ok?: boolean; code?: string; decision?: string; order_id?: string };
    if (!outcome.ok) return Response.json({ error: outcome.code ?? "offer_unavailable" }, { status: 409, headers: noStore });
    let nextDispatch: string | null = null;
    if (parsed.data.decision === "decline" && outcome.order_id) {
      const { data: next, error: dispatchError } = await admin.rpc("dispatch_next_driver", { p_order_id: outcome.order_id });
      if (dispatchError) return Response.json({ error: "dispatch_progress_failed" }, { status: 503, headers: noStore });
      nextDispatch = typeof next === "object" && next !== null && "result" in next && typeof next.result === "string" ? next.result : null;
    }
    return Response.json({ decision: outcome.decision, orderId: outcome.order_id ?? null, nextDispatch }, { headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

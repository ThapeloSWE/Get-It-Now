import { z } from "zod";
import { isSameOriginSubmission } from "../../../../lib/server/early-access.ts";
import { createSupabaseServerClient } from "../../../../lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const callSchema = z.object({
  threadId: z.string().uuid(),
  callMode: z.enum(["gsm_direct", "whatsapp_call"]),
  status: z.enum(["initiated", "answered", "missed", "completed", "failed"]).default("initiated"),
  durationSeconds: z.number().int().min(0).max(86400).default(0),
}).strict();

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) {
    return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: { "cache-control": "no-store" } });
  }
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400 }); }
  const parsed = callSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_call_event" }, { status: 400 });
  let supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  try { supabase = await createSupabaseServerClient(); }
  catch { return Response.json({ error: "service_unavailable" }, { status: 503 }); }
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return Response.json({ error: "authentication_required" }, { status: 401 });
  const { data, error: callError } = await supabase.rpc("log_order_call", {
    p_thread_id: parsed.data.threadId,
    p_call_mode: parsed.data.callMode,
    p_status: parsed.data.status,
    p_duration_seconds: parsed.data.durationSeconds,
  });
  if (callError) {
    const code = callError.message.match(/(authentication_required|invalid_call_mode|invalid_call_duration|chat_thread_not_found|chat_participant_required)/)?.[1];
    return Response.json({ error: code ?? "call_log_failed" }, { status: code ? 403 : 503 });
  }
  return Response.json({ call: data }, { status: 201, headers: { "cache-control": "no-store" } });
}

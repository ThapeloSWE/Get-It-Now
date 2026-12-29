import { createSupabaseServerClient } from "../../../../lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  let supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  try { supabase = await createSupabaseServerClient(); }
  catch { return Response.json({ error: "service_unavailable" }, { status: 503, headers: { "cache-control": "no-store" } }); }
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return Response.json({ error: "authentication_required" }, { status: 401 });
  const { data: config, error: configError } = await supabase
    .from("system_config").select("feature_flags").eq("id", true).single();
  if (configError || !config) return Response.json({ error: "feature_flags_unavailable" }, { status: 503 });
  const flags = config.feature_flags as Record<string, unknown>;
  if (flags.webrtc_voice_calls !== true) {
    return Response.json({ error: "webrtc_voice_calls_disabled", phase: "zone_1" }, { status: 404 });
  }
  const keyId = process.env.CLOUDFLARE_TURN_KEY_ID?.trim();
  const apiToken = process.env.CLOUDFLARE_REALTIME_API_TOKEN?.trim();
  if (!keyId || !apiToken) {
    return Response.json({ error: "turn_configuration_missing" }, { status: 503 });
  }
  let credentials: { iceServers?: Array<{ urls: string | string[]; username?: string; credential?: string }> } | null = null;
  try {
    const response = await fetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials?ttl=600`,
      { method: "POST", headers: { authorization: `Bearer ${apiToken}` }, cache: "no-store" },
    );
    if (response.ok) {
      const payload: unknown = await response.json();
      if (payload && typeof payload === "object" && "iceServers" in payload) {
        const record = payload as { iceServers?: Array<{ urls: string | string[]; username?: string; credential?: string }> };
        credentials = record;
      }
    }
  } catch {
    credentials = null;
  }
  if (!credentials?.iceServers?.length) {
    return Response.json({ error: "turn_credentials_unavailable" }, { status: 503 });
  }
  return Response.json({
    popiaNotice: "Voice call audio and metadata may be recorded for 7 days, then automatically deleted.",
    iceServers: credentials.iceServers,
  }, { headers: { "cache-control": "no-store" } });
}

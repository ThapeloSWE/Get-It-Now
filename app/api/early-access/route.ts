import { createClient } from "@supabase/supabase-js";
import { handleEarlyAccess, isSameOriginSubmission } from "../../../lib/server/early-access.ts";
import { createLogger } from "../../../lib/server/log.ts";
import { triggerWhatsAppWelcome } from "../../../lib/server/whatsapp-welcome.ts";
import type { CountdownDatabase } from "../../../lib/supabase/countdown-database.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const log = createLogger("early-access-api");

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) {
    return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: { "cache-control": "no-store" } });
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    log.error("early_access.misconfigured");
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: { "cache-control": "no-store" } });
  }
  const client = createClient<CountdownDatabase>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return handleEarlyAccess(request, {
    log,
    save: async (signup) => {
      const { data, error } = await client.rpc("save_countdown_lead", {
        p_request_id: signup.requestId,
        p_full_name: signup.fullName,
        p_email: signup.email,
        p_phone: signup.phone,
        p_role: signup.role,
        p_district: signup.district,
      });
      return { saved: data === "created" || data === "replayed", created: data === "created", error: error !== null || !["created", "replayed", "conflict"].includes(data ?? "") };
    },
    welcome: (signup) => triggerWhatsAppWelcome(signup.phone, signup.role, signup.fullName, {
      url: process.env.WHATSAPP_WEBHOOK_URL,
      token: process.env.WHATSAPP_WEBHOOK_TOKEN,
    }, log),
  });
}

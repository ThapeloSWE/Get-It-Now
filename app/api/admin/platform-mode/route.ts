import { hasMasterAdminRole } from "../../../../lib/server/admin-auth.ts";
import { parseAdminCommercialMetrics, parseAdminLeadCounts } from "../../../../lib/server/admin-lead-counts.ts";
import { createLogger } from "../../../../lib/server/log.ts";
import { createSupabaseServerClient } from "../../../../lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const log = createLogger("admin-platform-mode-api");
const noStore = { "cache-control": "no-store" };

function respond(status: number, body: Record<string, unknown>): Response {
  return Response.json(body, { status, headers: noStore });
}

async function authorizeMasterAdmin() {
  let supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  try {
    supabase = await createSupabaseServerClient();
  } catch {
    log.error("admin.supabase_unavailable");
    return respond(503, { error: "service_unavailable" });
  }

  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) return respond(401, { error: "authentication_required" });
  if (!hasMasterAdminRole(user.app_metadata)) return respond(403, { error: "master_admin_required" });

  const { data: assurance, error: assuranceError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (assuranceError) {
    log.error("admin.mfa_verification_failed");
    return respond(503, { error: "service_unavailable" });
  }
  if (assurance.currentLevel !== "aal2") return respond(403, { error: "mfa_required" });
  return supabase;
}

export async function GET(): Promise<Response> {
  const authorized = await authorizeMasterAdmin();
  if (authorized instanceof Response) return authorized;

  const [configResult, countsResult, metricsResult] = await Promise.all([
    authorized.from("system_config").select("platform_mode").eq("id", true).single(),
    authorized.rpc("admin_early_access_lead_counts"),
    authorized.rpc("admin_commercial_metrics"),
  ]);
  if (configResult.error || countsResult.error || metricsResult.error) {
    log.error("admin.dashboard_read_failed");
    return respond(503, { error: "service_unavailable" });
  }
  if (configResult.data.platform_mode !== "PRODUCTION_LIVE" && configResult.data.platform_mode !== "MAINTENANCE_LOCK") {
    log.error("admin.platform_mode_invalid");
    return respond(503, { error: "service_unavailable" });
  }
  const counts = parseAdminLeadCounts(countsResult.data);
  const metrics = parseAdminCommercialMetrics(metricsResult.data);
  if (!counts || !metrics) {
    log.error("admin.lead_counts_invalid");
    return respond(503, { error: "service_unavailable" });
  }
  return respond(200, { platformMode: configResult.data.platform_mode, counts, metrics });
}

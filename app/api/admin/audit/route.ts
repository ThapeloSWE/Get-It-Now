import { requireAdminApi } from "../../../../lib/server/admin-api.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const context = await requireAdminApi();
  if (context instanceof Response) return context;
  const { data, error } = await context.supabase
    .from("admin_audit_logs")
    .select("id,actor_user_id,action,target_type,target_id,metadata,created_at")
    .order("created_at", { ascending: false })
    .limit(200);
  if (error || !data) {
    return Response.json({ error: "audit_log_unavailable" }, { status: 503, headers: { "cache-control": "no-store" } });
  }
  const { data: rls, error: rlsError } = await context.supabase.rpc("admin_rls_integrity");
  if (rlsError || !rls || typeof rls !== "object") {
    return Response.json({ error: "rls_integrity_unavailable" }, { status: 503, headers: { "cache-control": "no-store" } });
  }
  const env = process.env;
  return Response.json({
    logs: data,
    security: {
      master_admin: true,
      mfa_aal2: true,
      rls,
      gateway_readiness: {
        ozow_payout: Boolean(env.OZOW_API_KEY && env.OZOW_SITE_CODE && env.OZOW_PRIVATE_KEY && env.OZOW_PAYOUT_NOTIFY_URL),
        stitch_payout: Boolean(env.STITCH_CLIENT_ID && env.STITCH_CLIENT_SECRET),
      },
    },
  }, {
    headers: { "cache-control": "no-store" },
  });
}

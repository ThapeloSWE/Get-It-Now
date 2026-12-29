import { z } from "zod";
import { isSameOriginSubmission } from "../../../../lib/server/early-access.ts";
import { requireAdminApi } from "../../../../lib/server/admin-api.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const noStore = { "cache-control": "no-store" };

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("vendor_status"), id: z.string().uuid(), status: z.enum(["pending", "active", "suspended"]) }).strict(),
  z.object({ action: z.literal("vendor_type"), id: z.string().uuid(), vendor_type: z.enum(["retail", "service", "hybrid"]) }).strict(),
  z.object({ action: z.literal("vendor_operational_status"), id: z.string().uuid(), operational_status: z.enum(["open", "paused", "closed"]) }).strict(),
  z.object({ action: z.literal("vendor_verified_pro"), id: z.string().uuid(), verified: z.boolean() }).strict(),
  z.object({ action: z.literal("vendor_commission"), id: z.string().uuid(), rate_bps: z.number().int().min(0).max(10000) }).strict(),
  z.object({ action: z.literal("vendor_payout_hold"), id: z.string().uuid(), held: z.boolean() }).strict(),
  z.object({ action: z.literal("catalog_moderation"), id: z.string().uuid(), moderation_status: z.enum(["visible", "hidden"]) }).strict(),
]);

export async function GET(): Promise<Response> {
  const context = await requireAdminApi();
  if (context instanceof Response) return context;
  const { data, error } = await context.supabase.rpc("admin_control_queue", { p_domain: "vendors" });
  if (error || !data) return Response.json({ error: "vendor_queue_unavailable" }, { status: 503, headers: noStore });
  return Response.json({ queue: data }, { headers: noStore });
}

export async function PATCH(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore }); }
  const parsed = actionSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_vendor_action" }, { status: 400, headers: noStore });
  const context = await requireAdminApi();
  if (context instanceof Response) return context;
  const { action, id, ...payload } = parsed.data;
  if (action === "vendor_status" && parsed.data.status === "active") {
    const { data: application, error: applicationError } = await context.supabase.from("kyc_applications")
      .select("status")
      .eq("vendor_id", id)
      .eq("application_role", "vendor")
      .maybeSingle();
    if (applicationError) return Response.json({ error: "kyc_status_unavailable" }, { status: 503, headers: noStore });
    if (application?.status !== "approved") return Response.json({ error: "kyc_review_required" }, { status: 409, headers: noStore });
  }
  const { data, error } = await context.supabase.rpc("admin_apply_control", {
    p_action: action,
    p_target_id: id,
    p_payload: { ...payload, target_type: action === "catalog_moderation" ? "catalog_item" : "vendor" },
  });
  if (error) {
    const code = error.message.match(/(master_admin_required|vendor_not_found|catalog_item_not_found|invalid_vendor_status|invalid_vendor_type|invalid_vendor_operational_status|invalid_verified_badge|invalid_commission_rate|invalid_payout_hold|invalid_catalog_moderation)/)?.[1];
    return Response.json({ error: code ?? "vendor_action_failed" }, { status: code ? 409 : 503, headers: noStore });
  }
  return Response.json({ result: data }, { headers: noStore });
}

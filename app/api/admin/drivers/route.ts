import { z } from "zod";
import { isSameOriginSubmission } from "../../../../lib/server/early-access.ts";
import { requireAdminApi } from "../../../../lib/server/admin-api.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const noStore = { "cache-control": "no-store" };

const actionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("driver_verification"),
    id: z.string().uuid(),
    is_verified: z.boolean(),
    license_verified: z.boolean(),
    disc_verified: z.boolean(),
    thermal_bag_verified: z.boolean(),
  }).strict(),
  z.object({ action: z.literal("driver_suspension"), id: z.string().uuid(), suspended: z.boolean() }).strict(),
  z.object({ action: z.literal("driver_payout_hold"), id: z.string().uuid(), held: z.boolean() }).strict(),
  z.object({ action: z.literal("driver_payout_decision"), id: z.string().uuid(), decision: z.enum(["approve", "reject"]) }).strict(),
  z.object({ action: z.literal("driver_incident_resolve"), id: z.string().uuid(), resolution: z.enum(["resolved", "dismissed"]) }).strict(),
  z.object({ action: z.literal("driver_reassign_order"), id: z.string().uuid(), driver_id: z.string().uuid() }).strict(),
]);

export async function GET(): Promise<Response> {
  const context = await requireAdminApi();
  if (context instanceof Response) return context;
  const { data, error } = await context.supabase.rpc("admin_control_queue", { p_domain: "drivers" });
  if (error || !data) return Response.json({ error: "driver_queue_unavailable" }, { status: 503, headers: noStore });
  return Response.json({ queue: data }, { headers: noStore });
}

export async function PATCH(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore }); }
  const parsed = actionSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_driver_action" }, { status: 400, headers: noStore });
  const context = await requireAdminApi();
  if (context instanceof Response) return context;
  const { action, id, ...payload } = parsed.data;
  if (action === "driver_verification" && parsed.data.is_verified) {
    const { data: application, error: applicationError } = await context.supabase.from("kyc_applications")
      .select("status")
      .eq("profile_id", id)
      .eq("application_role", "driver")
      .maybeSingle();
    if (applicationError) return Response.json({ error: "kyc_status_unavailable" }, { status: 503, headers: noStore });
    if (application?.status !== "approved") return Response.json({ error: "kyc_review_required" }, { status: 409, headers: noStore });
  }
  const { data, error } = await context.supabase.rpc("admin_apply_control", {
    p_action: action,
    p_target_id: id,
    p_payload: { ...payload, target_type: action === "driver_reassign_order" ? "order" : action.includes("incident") ? "driver_incident" : "driver" },
  });
  if (error) {
    const code = error.message.match(/(master_admin_required|driver_not_found|invalid_driver_verification|invalid_driver_suspension|invalid_payout_hold|invalid_payout_decision|payout_request_not_found|invalid_incident_resolution|incident_not_open|invalid_dispatch_reassignment|order_not_reassignable)/)?.[1];
    return Response.json({ error: code ?? "driver_action_failed" }, { status: code ? 409 : 503, headers: noStore });
  }
  return Response.json({ result: data }, { headers: noStore });
}

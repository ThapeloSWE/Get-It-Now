import { z } from "zod";
import { isSameOriginSubmission } from "../../../../lib/server/early-access.ts";
import { requireAdminApi } from "../../../../lib/server/admin-api.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const noStore = { "cache-control": "no-store" };

const actionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("refund_wallet"),
    dispute_id: z.string().uuid(),
    amount_minor: z.number().int().positive(),
    description: z.string().trim().min(1).max(300).default("Approved dispute refund"),
  }).strict(),
  z.object({ action: z.literal("dismiss_dispute"), dispute_id: z.string().uuid() }).strict(),
  z.object({
    action: z.literal("manual_wallet_credit"),
    user_id: z.string().uuid(),
    amount_minor: z.number().int().positive(),
    entry_type: z.enum(["credit_refund", "credit_referral"]),
    reference: z.string().trim().min(1).max(200),
    description: z.string().trim().min(1).max(300),
  }).strict(),
  z.object({
    action: z.literal("review_moderation"),
    review_id: z.string().uuid(),
    moderation_status: z.enum(["visible", "hidden"]),
  }).strict(),
  z.object({
    action: z.literal("popia_deletion_decision"),
    request_id: z.string().uuid(),
    status: z.enum(["approved", "rejected"]),
  }).strict(),
]);

export async function GET(request: Request): Promise<Response> {
  const context = await requireAdminApi();
  if (context instanceof Response) return context;
  const exportUserId = new URL(request.url).searchParams.get("export_user");
  if (exportUserId) {
    const userId = z.string().uuid().safeParse(exportUserId);
    if (!userId.success) return Response.json({ error: "invalid_export_user" }, { status: 400, headers: noStore });
    const { data, error } = await context.supabase.rpc("admin_popia_export", { p_user_id: userId.data });
    if (error || !data) {
      const code = error?.message.match(/(master_admin_required|profile_not_found)/)?.[1];
      return Response.json({ error: code ?? "popia_export_unavailable" }, { status: code ? 404 : 503, headers: noStore });
    }
    return Response.json({ export: data }, { headers: noStore });
  }
  const { data, error } = await context.supabase.rpc("admin_control_queue", { p_domain: "disputes" });
  if (error || !data) return Response.json({ error: "disputes_queue_unavailable" }, { status: 503, headers: noStore });
  return Response.json({ queue: data }, { headers: noStore });
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore }); }
  const parsed = actionSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_dispute_action" }, { status: 400, headers: noStore });
  const context = await requireAdminApi();
  if (context instanceof Response) return context;
  const action = parsed.data;

  if (action.action === "refund_wallet" || action.action === "dismiss_dispute") {
    const { data, error } = await context.supabase.rpc("admin_resolve_dispute", {
      p_dispute_id: action.dispute_id,
      p_action: action.action === "refund_wallet" ? "refund_wallet" : "dismiss",
      p_amount_minor: action.action === "refund_wallet" ? action.amount_minor : 0,
      p_reference: action.action === "refund_wallet" ? `GIN-DISPUTE-REFUND:${action.dispute_id}` : null,
      p_description: action.action === "refund_wallet" ? action.description : null,
    });
    if (error) {
      const code = error.message.match(/(master_admin_required|invalid_dispute_action|dispute_not_open|invalid_refund_amount|refund_exceeds_paid_total|invalid_wallet_credit|wallet_credit_idempotency_conflict)/)?.[1];
      return Response.json({ error: code ?? "dispute_resolution_failed" }, { status: code ? 409 : 503, headers: noStore });
    }
    return Response.json({ result: data }, { headers: noStore });
  }

  if (action.action === "manual_wallet_credit") {
    const { data, error } = await context.supabase.rpc("apply_wallet_credit", {
      p_user_id: action.user_id,
      p_amount_minor: action.amount_minor,
      p_entry_type: action.entry_type,
      p_reference: action.reference,
      p_description: action.description,
    });
    if (error) {
      const code = error.message.match(/(master_admin_required|invalid_wallet_credit|wallet_profile_not_found|wallet_credit_idempotency_conflict)/)?.[1];
      return Response.json({ error: code ?? "wallet_credit_failed" }, { status: code ? 409 : 503, headers: noStore });
    }
    return Response.json({ result: data }, { headers: noStore });
  }

  const targetId = action.action === "review_moderation" ? action.review_id : action.request_id;
  const payload = action.action === "review_moderation"
    ? { moderation_status: action.moderation_status, target_type: "review" }
    : { status: action.status, target_type: "account_deletion_request" };
  const { data, error } = await context.supabase.rpc("admin_apply_control", {
    p_action: action.action,
    p_target_id: targetId,
    p_payload: payload,
  });
  if (error) {
    const code = error.message.match(/(master_admin_required|invalid_review_moderation|review_not_found|invalid_popia_decision|popia_request_not_pending)/)?.[1];
    return Response.json({ error: code ?? "admin_action_failed" }, { status: code ? 409 : 503, headers: noStore });
  }
  return Response.json({ result: data }, { headers: noStore });
}

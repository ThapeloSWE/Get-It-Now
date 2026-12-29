import { z } from "zod";
import { isSameOriginSubmission } from "../../../../lib/server/early-access.ts";
import { requireAdminApi } from "../../../../lib/server/admin-api.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const noStore = { "cache-control": "no-store" };

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("release_completed_order"), order_id: z.string().uuid() }).strict(),
  z.object({ action: z.literal("release_completed_booking"), booking_id: z.string().uuid() }).strict(),
  z.object({
    action: z.literal("refund_to_wallet"),
    transaction_id: z.string().uuid(),
    amount_minor: z.number().int().positive(),
    reference: z.string().trim().min(1).max(200),
    description: z.string().trim().min(1).max(300),
  }).strict(),
]);

export async function GET(): Promise<Response> {
  const context = await requireAdminApi();
  if (context instanceof Response) return context;
  const { data, error } = await context.supabase.rpc("admin_control_queue", { p_domain: "escrow" });
  if (error || !data) return Response.json({ error: "escrow_queue_unavailable" }, { status: 503, headers: noStore });
  return Response.json({ queue: data }, { headers: noStore });
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore }); }
  const parsed = actionSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_escrow_action" }, { status: 400, headers: noStore });
  const context = await requireAdminApi();
  if (context instanceof Response) return context;
  if (parsed.data.action === "release_completed_order" || parsed.data.action === "release_completed_booking") {
    const { data, error } = await context.supabase.rpc("admin_apply_control", {
      p_action: parsed.data.action === "release_completed_order" ? "escrow_release_order" : "escrow_release_booking",
      p_target_id: parsed.data.action === "release_completed_order" ? parsed.data.order_id : parsed.data.booking_id,
      p_payload: { target_type: parsed.data.action === "release_completed_order" ? "order" : "service_booking" },
    });
    if (error) {
      const code = error.message.match(/(master_admin_required|escrow_release_checks_failed|escrow_not_releasable|booking_escrow_release_checks_failed|booking_escrow_not_releasable)/)?.[1];
      return Response.json({ error: code ?? "escrow_release_failed" }, { status: code ? 409 : 503, headers: noStore });
    }
    return Response.json({ result: data }, { headers: noStore });
  }
  const { data, error } = await context.supabase.rpc("admin_refund_payment_to_wallet", {
    p_transaction_id: parsed.data.transaction_id,
    p_amount_minor: parsed.data.amount_minor,
    p_reference: parsed.data.reference,
    p_description: parsed.data.description,
  });
  if (error) {
    const code = error.message.match(/(master_admin_required|invalid_refund|payment_not_refundable|invalid_refund_reference|refund_exceeds_paid_total|invalid_wallet_credit|wallet_credit_idempotency_conflict)/)?.[1];
    return Response.json({ error: code ?? "wallet_refund_failed" }, { status: code ? 409 : 503, headers: noStore });
  }
  return Response.json({ result: data }, { headers: noStore });
}

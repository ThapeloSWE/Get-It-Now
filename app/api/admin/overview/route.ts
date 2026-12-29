import { z } from "zod";
import { isSameOriginSubmission } from "../../../../lib/server/early-access.ts";
import { requireAdminApi } from "../../../../lib/server/admin-api.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const noStore = { "cache-control": "no-store" };

const feeRulesSchema = z.object({
  min_item_subtotal_minor: z.number().int().min(0),
  small_order_threshold_minor: z.number().int().min(0),
  card_min_basket_minor: z.number().int().min(0),
  customer_service_fee_minor: z.literal(0),
  gateway_fee_minor: z.literal(0),
}).strict().superRefine((rules, context) => {
  if (rules.min_item_subtotal_minor !== 5000
    || rules.small_order_threshold_minor !== 10000
    || rules.card_min_basket_minor !== 5000
    || rules.customer_service_fee_minor !== 0
    || rules.gateway_fee_minor !== 0) {
    context.addIssue({ code: "custom", path: ["rules"], message: "Invalid checkout pricing rules." });
  }
});
const payoutScheduleSchema = z.object({
  min_withdrawal_minor: z.number().int().min(5000),
  nedbank_eft_batch_fee_minor: z.number().int().min(0),
  interbank_eft_batch_fee_minor: z.number().int().min(0),
  instant_payshap_rtc_fee_minor: z.number().int().min(0),
  instant_ozow_stitch_fee_minor: z.number().int().min(0),
  restock_float_fee_minor: z.number().int().min(0),
}).strict();
const activeZoneSchema = z.object({
  id: z.string().trim().min(1).max(80),
  province: z.string().trim().min(1).max(80),
  district: z.string().trim().min(1).max(100),
  active: z.boolean(),
  base_fee_minor: z.number().int().min(0),
  per_km_minor: z.number().int().min(0),
}).strict();
const controlSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("set_platform_mode"), mode: z.enum(["PRODUCTION_LIVE", "MAINTENANCE_LOCK"]) }).strict(),
  z.object({ action: z.literal("set_active_zones"), zones: z.array(activeZoneSchema).max(100) }).strict(),
  z.object({ action: z.literal("set_surge_caps"), surge_caps: z.record(z.number().int().min(0).max(10000)) }).strict(),
  z.object({ action: z.literal("set_checkout_fee_rules"), rules: feeRulesSchema }).strict(),
  z.object({ action: z.literal("set_payout_fee_schedule"), schedule: payoutScheduleSchema }).strict(),
  z.object({
    action: z.literal("set_emergency_banner"),
    banner: z.object({ enabled: z.boolean(), message: z.string().max(300) }).strict(),
  }).strict(),
  z.object({ action: z.literal("toggle_vendor_featured"), vendor_id: z.string().uuid(), is_featured: z.boolean() }).strict(),
]);

export async function GET(): Promise<Response> {
  const context = await requireAdminApi();
  if (context instanceof Response) return context;
  const { data, error } = await context.supabase.rpc("admin_dashboard_summary");
  if (error || !data || typeof data !== "object") {
    return Response.json({ error: "admin_overview_unavailable" }, { status: 503, headers: { "cache-control": "no-store" } });
  }
  const { data: config, error: configError } = await context.supabase
    .from("system_config")
    .select("platform_mode,active_zones,surge_caps,checkout_fee_rules,payout_fee_schedule,emergency_banner")
    .eq("id", true)
    .single();
  if (configError || !config) {
    return Response.json({ error: "admin_controls_unavailable" }, { status: 503, headers: noStore });
  }
  return Response.json({ overview: data, controls: config }, { headers: noStore });
}

export async function PATCH(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) {
    return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore });
  }
  const parsed = controlSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_admin_control" }, { status: 400, headers: noStore });
  const context = await requireAdminApi();
  if (context instanceof Response) return context;

  const { action, ...values } = parsed.data;
  const targetId = parsed.data.action === "toggle_vendor_featured" ? parsed.data.vendor_id : null;
  const { data, error } = await context.supabase.rpc("admin_apply_control", {
    p_action: action,
    p_target_id: targetId,
    p_payload: {
      ...values,
      ...(action === "toggle_vendor_featured" ? { target_type: "vendor" } : { target_type: "system_config" }),
    },
  });
  if (error) {
    const code = error.message.match(/(master_admin_required|invalid_platform_mode|invalid_active_zones|invalid_surge_caps|invalid_checkout_fee_rules|invalid_payout_fee_schedule|invalid_emergency_banner|vendor_not_found)/)?.[1];
    return Response.json({ error: code ?? "admin_control_update_failed" }, { status: code ? 409 : 503, headers: noStore });
  }
  return Response.json({ result: data }, { headers: noStore });
}

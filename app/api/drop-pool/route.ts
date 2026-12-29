import { z } from "zod";
import { isSameOriginSubmission } from "../../../lib/server/early-access.ts";
import { createSupabaseServerClient } from "../../../lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const createSchema = z.object({
  action: z.literal("create"),
  vendorId: z.string().uuid().optional(),
  dropoffAddressId: z.string().uuid().optional(),
  items: z.array(z.object({
    catalog_item_id: z.string().uuid(),
    quantity: z.number().int().min(1).max(99),
    subtotal_minor: z.number().int().min(0).max(10000000),
  }).strict()).min(1).max(50),
}).strict();
const joinSchema = z.object({
  action: z.literal("join"),
  inviteCode: z.string().trim().min(6).max(32),
  items: z.array(z.object({
    catalog_item_id: z.string().uuid(),
    quantity: z.number().int().min(1).max(99),
    subtotal_minor: z.number().int().min(0).max(10000000),
  }).strict()).min(1).max(50),
}).strict();
const allocateSchema = z.object({
  action: z.literal("allocate"),
  poolId: z.string().uuid(),
  deliveryFeeMinor: z.number().int().min(0).max(100000),
}).strict();
const paidSchema = z.object({
  action: z.literal("mark_paid"),
  poolId: z.string().uuid(),
  paymentReference: z.string().trim().min(8).max(100),
}).strict();
const actionSchema = z.discriminatedUnion("action", [createSchema, joinSchema, allocateSchema, paidSchema]);

async function getClient() {
  try {
    const supabase = await createSupabaseServerClient();
    const { data: { user }, error } = await supabase.auth.getUser();
    if (error || !user) return Response.json({ error: "authentication_required" }, { status: 401 });
    return { supabase, user };
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503 });
  }
}

export async function GET(request: Request): Promise<Response> {
  const context = await getClient();
  if (context instanceof Response) return context;
  const poolId = new URL(request.url).searchParams.get("poolId");
  if (!poolId || !z.string().uuid().safeParse(poolId).success) {
    return Response.json({ error: "invalid_pool_id" }, { status: 400 });
  }
  const [{ data: pool, error: poolError }, { data: members, error: membersError }] = await Promise.all([
    context.supabase.from("drop_pool_carts").select("id,invite_code,status,expires_at,host_user_id,vendor_id,dropoff_address_id").eq("id", poolId).single(),
    context.supabase.from("drop_pool_members").select("id,user_id,items,subtotal_minor,delivery_share_minor,payment_reference,paid_at,created_at").eq("pool_id", poolId).order("created_at"),
  ]);
  if (poolError || membersError || !pool) return Response.json({ error: "drop_pool_unavailable" }, { status: 404 });
  return Response.json({ pool, members: members ?? [] }, { headers: { "cache-control": "no-store" } });
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403 });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400 }); }
  const parsed = actionSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_drop_pool_action" }, { status: 400 });
  const context = await getClient();
  if (context instanceof Response) return context;
  if (parsed.data.action === "create") {
    const { data, error } = await context.supabase.rpc("create_drop_pool", {
      p_vendor_id: parsed.data.vendorId ?? null,
      p_dropoff_address_id: parsed.data.dropoffAddressId ?? null,
      p_items: parsed.data.items,
    });
    if (error) return Response.json({ error: error.message.includes("dropoff_address") ? "dropoff_address_not_owned" : "drop_pool_create_failed" }, { status: 409 });
    return Response.json({ pool: data }, { status: 201 });
  }
  if (parsed.data.action === "join") {
    const { data, error } = await context.supabase.rpc("join_drop_pool", {
      p_invite_code: parsed.data.inviteCode,
      p_items: parsed.data.items,
    });
    if (error) return Response.json({ error: "drop_pool_not_joinable" }, { status: 409 });
    return Response.json({ pool: data });
  }
  if (parsed.data.action === "allocate") {
    const { data, error } = await context.supabase.rpc("allocate_drop_pool_delivery", {
      p_pool_id: parsed.data.poolId,
      p_delivery_fee_minor: parsed.data.deliveryFeeMinor,
    });
    if (error) return Response.json({ error: "drop_pool_allocate_failed" }, { status: 409 });
    return Response.json({ allocation: data });
  }
  const { data, error } = await context.supabase.rpc("mark_drop_pool_member_paid", {
    p_pool_id: parsed.data.poolId,
    p_payment_reference: parsed.data.paymentReference,
  });
  if (error) return Response.json({ error: "drop_pool_payment_failed" }, { status: 409 });
  return Response.json({ payment: data });
}

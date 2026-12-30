import { z } from "zod";
import { requireAdminApi } from "../../../../lib/server/admin-api.ts";
import { isSameOriginSubmission } from "../../../../lib/server/early-access.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "cache-control": "no-store" };

const couponSchema = z.object({
  action: z.literal("upsert"),
  payload: z.object({
    id: z.string().uuid().optional(),
    code: z.string().trim().min(1).max(80).optional(),
    code_mode: z.enum(["shared_code","unique_batch","auto_apply"]),
    funding_class: z.enum(["platform_promo","vendor_funded","goodwill_credit","paid_prepaid_voucher"]),
    vendor_id: z.string().uuid().optional(),
    discount_type: z.enum(["fixed_rand","percent","free_delivery"]),
    discount_value_minor: z.number().int().min(0).max(100000000).optional(),
    discount_percent_bps: z.number().int().min(0).max(10000).optional(),
    max_discount_minor: z.number().int().min(0).max(100000000).optional(),
    status: z.enum(["draft","active","paused","archived"]),
    disclosure: z.string().trim().min(1).max(2000),
    min_item_subtotal_minor: z.number().int().min(0).max(100000000).optional(),
    max_item_subtotal_minor: z.number().int().min(0).max(100000000).optional(),
    allowed_rails: z.array(z.enum(["instant_eft","payshap","capitec_pay","card","wallet","bnpl","apple_pay","google_pay"])).optional(),
    allowed_vehicle_classes: z.array(z.enum(["walker","bicycle","e_bike","motorbike","car","bakkie","truck"])).optional(),
    allowed_store_ids: z.array(z.string().uuid()).optional(),
    excluded_store_ids: z.array(z.string().uuid()).optional(),
    included_category_slugs: z.array(z.string().trim().min(1).max(80)).optional(),
    excluded_category_slugs: z.array(z.string().trim().min(1).max(80)).optional(),
    kyc_tier: z.enum(["tier_0_none","tier_1_phone_otp","tier_2_identity_lite","tier_3_sa_id_verified","tier_4_merchant_b2b"]).optional(),
    lifetime_limit: z.number().int().min(0).max(100000).optional(),
    daily_limit: z.number().int().min(0).max(100000).optional(),
    weekly_limit: z.number().int().min(0).max(100000).optional(),
    monthly_limit: z.number().int().min(0).max(100000).optional(),
    rolling_30d_limit: z.number().int().min(0).max(100000).optional(),
    cooldown_minutes: z.number().int().min(0).max(525600).optional(),
    total_redemption_limit: z.number().int().min(1).max(1000000).optional(),
    budget_minor: z.number().int().min(0).max(100000000).optional(),
    valid_from: z.string().datetime({ offset: true }).optional(),
    valid_until: z.string().datetime({ offset: true }).optional(),
    allowed_weekdays: z.array(z.number().int().min(0).max(6)).optional(),
    allowed_start_sast: z.string().regex(/^\d{2}:\d{2}$/).optional(),
    allowed_end_sast: z.string().regex(/^\d{2}:\d{2}$/).optional(),
    stacking_mode: z.enum(["exclusive","stack_with_paid_voucher","stack_group_id"]).optional(),
    stack_group_id: z.string().trim().max(80).optional(),
    reason: z.string().trim().min(3).max(500).optional(),
  }).strict(),
}).strict();

const controlSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("freeze"), frozen: z.boolean(), reason: z.string().trim().min(3).max(500) }).strict(),
  z.object({ action: z.literal("pause"), id: z.string().uuid(), reason: z.string().trim().min(3).max(500) }).strict(),
  z.object({ action: z.literal("activate"), id: z.string().uuid(), reason: z.string().trim().min(3).max(500) }).strict(),
  z.object({ action: z.literal("generate_unique_batch"), campaign_id: z.string().uuid(), prefix: z.string().trim().min(2).max(20), quantity: z.number().int().min(1).max(1000) }).strict(),
]);

export async function GET(): Promise<Response> {
  const context = await requireAdminApi();
  if (context instanceof Response) return context;
  const [coupons, redemptions, identities, audit, freeze] = await Promise.all([
    context.supabase.from("coupons").select("*").order("created_at",{ascending:false}).limit(500),
    context.supabase.from("coupon_redemptions").select("id,coupon_id,customer_id,order_id,idempotency_key,state,held_discount_minor,final_discount_minor,kyc_tier,reservation_expires_at,reversed_reason,created_at,finalized_at").order("created_at",{ascending:false}).limit(500),
    context.supabase.from("coupon_identity_registry").select("id,identity_type,identity_hash,purpose,retain_until,created_at").order("created_at",{ascending:false}).limit(500),
    context.supabase.from("coupon_audit_log").select("id,actor_user_id,action,coupon_id,target_type,target_id,reason,old_value,new_value,created_at").order("created_at",{ascending:false}).limit(500),
    context.supabase.from("feature_flags").select("enabled").eq("flag_key","promo_freeze").eq("scope","global").maybeSingle(),
  ]);
  if (coupons.error || redemptions.error || identities.error || audit.error || freeze.error) {
    return Response.json({ error:"coupon_admin_data_unavailable" }, { status:503, headers:noStore });
  }
  return Response.json({
    coupons: coupons.data ?? [],
    redemptions: redemptions.data ?? [],
    identities: identities.data ?? [],
    audit: audit.data ?? [],
    frozen: freeze.data?.enabled === true,
  }, { headers:noStore });
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return Response.json({error:"origin_not_allowed"}, {status:403,headers:noStore});
  let body: unknown;
  try { body=await request.json(); } catch { return Response.json({error:"invalid_body"}, {status:400,headers:noStore}); }
  const parsed=couponSchema.safeParse(body);
  if (!parsed.success) return Response.json({error:"invalid_coupon_payload"}, {status:400,headers:noStore});
  const context=await requireAdminApi();
  if (context instanceof Response) return context;
  const { data,error }=await context.supabase.rpc("admin_upsert_coupon",{p_payload:parsed.data.payload});
  if (error) return Response.json({error:error.message.includes("paid_voucher")?"paid_voucher_minimum_three_year_validity":"coupon_save_failed"}, {status:409,headers:noStore});
  return Response.json({coupon:data},{status:201,headers:noStore});
}

export async function PATCH(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return Response.json({error:"origin_not_allowed"}, {status:403,headers:noStore});
  let body: unknown;
  try { body=await request.json(); } catch { return Response.json({error:"invalid_body"}, {status:400,headers:noStore});
  }
  const parsed=controlSchema.safeParse(body);
  if (!parsed.success) return Response.json({error:"invalid_coupon_control"}, {status:400,headers:noStore});
  const context=await requireAdminApi();
  if (context instanceof Response) return context;

  if (parsed.data.action==="freeze") {
    const { error }=await context.supabase.from("feature_flags").update({
      enabled:parsed.data.frozen,
      description:parsed.data.reason,
      updated_at:new Date().toISOString(),
    }).eq("flag_key","promo_freeze").eq("scope","global");
    if (error) return Response.json({error:"coupon_freeze_failed"}, {status:503,headers:noStore});
    await context.supabase.from("coupon_audit_log").insert({
      actor_user_id:context.userId,action:"promo_freeze_changed",target_type:"feature_flag",
      target_id:"promo_freeze",reason:parsed.data.reason,new_value:{enabled:parsed.data.frozen},
    });
    return Response.json({frozen:parsed.data.frozen}, {headers:noStore});
  }

  if (parsed.data.action==="pause") {
    const { data,error }=await context.supabase.from("coupons").update({
      status:"paused",updated_at:new Date().toISOString(),
    }).eq("id",parsed.data.id).select("id").maybeSingle();
    if (error || !data) return Response.json({error:"coupon_pause_failed"}, {status:503,headers:noStore});
    await context.supabase.from("coupon_audit_log").insert({
      actor_user_id:context.userId,action:"coupon_paused",coupon_id:parsed.data.id,
      target_type:"coupon",target_id:parsed.data.id,reason:parsed.data.reason,new_value:{status:"paused"},
    });
    return Response.json({id:parsed.data.id,status:"paused"}, {headers:noStore});
  }

  if (parsed.data.action==="activate") {
    const { data,error }=await context.supabase.from("coupons").update({
      status:"active",updated_at:new Date().toISOString(),
    }).eq("id",parsed.data.id).select("id,status").maybeSingle();
    if(error||!data) return Response.json({error:"coupon_activation_failed"}, {status:503,headers:noStore});
    await context.supabase.from("coupon_audit_log").insert({
      actor_user_id:context.userId,action:"coupon_activated",coupon_id:parsed.data.id,
      target_type:"coupon",target_id:parsed.data.id,reason:parsed.data.reason,new_value:{status:"active"},
    });
    return Response.json({id:parsed.data.id,status:"active"}, {headers:noStore});
  }

  if (parsed.data.action !== "generate_unique_batch") {
    return Response.json({error:"invalid_coupon_control"}, {status:400,headers:noStore});
  }

  const batchControl = parsed.data as Extract<typeof parsed.data,{action:"generate_unique_batch"}>;
  const { data: campaign,error:campaignError }=await context.supabase.from("coupons")
    .select("id,status").eq("id",batchControl.campaign_id).maybeSingle();
  if (campaignError || !campaign) return Response.json({error:"coupon_campaign_not_found"}, {status:404,headers:noStore});
  const batch:string[]=[];
  for (let index=0;index<batchControl.quantity;index+=1) {
    const suffix=crypto.randomUUID().replace(/-/g,"").slice(0,10).toUpperCase();
    batch.push(`${batchControl.prefix}-${suffix}`);
  }
  const rows=batch.map((code)=>({campaign_id:batchControl.campaign_id,code}));
  const { error }=await context.supabase.from("coupon_unique_codes").insert(rows);
  if (error) return Response.json({error:"unique_coupon_generation_failed"}, {status:503,headers:noStore});
  await context.supabase.from("coupon_audit_log").insert({
    actor_user_id:context.userId,action:"unique_coupon_batch_generated",coupon_id:batchControl.campaign_id,
    target_type:"coupon",target_id:batchControl.campaign_id,
    new_value:{quantity:batchControl.quantity,prefix:batchControl.prefix},
  });
  return Response.json({codes:batch}, {headers:noStore});
}

import { z } from "zod";
import { NextResponse } from "next/server";
import { isSameOriginSubmission } from "../../../../lib/server/early-access.ts";
import { createSupabaseServerClient } from "../../../../lib/supabase/server";

export const dynamic = "force-dynamic";
const noStore = { "cache-control": "no-store" };
const stageSchema = z.object({
  vendorOrderId: z.string().uuid(),
  status: z.enum(["preparing", "ready_for_pickup"]),
}).strict();

async function getVendorAccess() {
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return { response: NextResponse.json({ error: "authentication_required" }, { status: 401, headers: noStore }) };
  const { data: owned, error: ownerError } = await supabase.from("vendors").select("id").eq("owner_id", user.id).maybeSingle();
  if (ownerError) return { response: NextResponse.json({ error: "service_unavailable" }, { status: 503, headers: noStore }) };
  if (owned) return { supabase, vendor: owned, role: "owner" };
  const { data: staff, error: staffError } = await supabase.from("vendor_staff")
    .select("vendor_id,staff_role")
    .eq("user_id", user.id)
    .eq("is_active", true)
    .maybeSingle();
  if (staffError) return { response: NextResponse.json({ error: "service_unavailable" }, { status: 503, headers: noStore }) };
  if (!staff || !["manager", "cashier_orders", "dispatch_handoff"].includes(staff.staff_role)) {
    return { response: NextResponse.json({ error: "order_access_denied" }, { status: 403, headers: noStore }) };
  }
  return { supabase, vendor: { id: staff.vendor_id }, role: staff.staff_role };
}

export async function GET(): Promise<Response> {
  try {
    const context = await getVendorAccess();
    if ("response" in context) return context.response;
    const { data, error } = await context.supabase.rpc("vendor_staff_order_queue", { p_vendor_id: context.vendor.id });
    if (error) return NextResponse.json({ error: "order_queue_unavailable" }, { status: 503, headers: noStore });
    return NextResponse.json({ orders: data ?? [], role: context.role }, { headers: noStore });
  } catch {
    return NextResponse.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return NextResponse.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "invalid_body" }, { status: 400, headers: noStore }); }
  const parsed = stageSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "invalid_order_stage" }, { status: 400, headers: noStore });
  try {
    const context = await getVendorAccess();
    if ("response" in context) return context.response;
    const { data, error } = await context.supabase.rpc("vendor_staff_set_order_stage", {
      p_vendor_order_id: parsed.data.vendorOrderId,
      p_next_status: parsed.data.status,
    });
    if (error) return NextResponse.json({ error: "order_stage_update_failed" }, { status: 403, headers: noStore });
    return NextResponse.json({ status: data }, { headers: noStore });
  } catch {
    return NextResponse.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

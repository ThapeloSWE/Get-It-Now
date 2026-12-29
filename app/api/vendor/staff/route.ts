import { z } from "zod";
import { NextResponse } from "next/server";
import { isSameOriginSubmission } from "../../../../lib/server/early-access.ts";
import { createSupabaseServerClient } from "../../../../lib/supabase/server";

export const dynamic = "force-dynamic";
const noStore = { "cache-control": "no-store" };
const createSchema = z.object({
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().min(1).max(80),
  email: z.string().trim().email().max(254).transform((email) => email.toLowerCase()),
  role: z.enum(["manager", "cashier_orders", "catalog_clerk", "dispatch_handoff", "technician"]),
}).strict();
const idSchema = z.object({ id: z.string().uuid() }).strict();

async function getOwnerContext() {
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return { response: NextResponse.json({ error: "authentication_required" }, { status: 401, headers: noStore }) };
  const { data: vendor, error } = await supabase.from("vendors").select("id").eq("owner_id", user.id).maybeSingle();
  if (error) return { response: NextResponse.json({ error: "service_unavailable" }, { status: 503, headers: noStore }) };
  if (!vendor) return { response: NextResponse.json({ error: "vendor_owner_required" }, { status: 403, headers: noStore }) };
  return { supabase, vendor };
}

export async function GET(): Promise<Response> {
  try {
    const context = await getOwnerContext();
    if ("response" in context) return context.response;
    const { data, error } = await context.supabase.from("vendor_staff")
      .select("id,first_name,last_name,email,staff_role,is_active,created_at")
      .eq("vendor_id", context.vendor.id)
      .order("created_at", { ascending: false });
    if (error) return NextResponse.json({ error: "staff_load_failed" }, { status: 503, headers: noStore });
    return NextResponse.json({ staff: data ?? [] }, { headers: noStore });
  } catch {
    return NextResponse.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return NextResponse.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "invalid_body" }, { status: 400, headers: noStore }); }
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "invalid_staff_member" }, { status: 400, headers: noStore });
  try {
    const context = await getOwnerContext();
    if ("response" in context) return context.response;
    const { data, error } = await context.supabase.from("vendor_staff").insert({
      vendor_id: context.vendor.id,
      first_name: parsed.data.firstName,
      last_name: parsed.data.lastName,
      email: parsed.data.email,
      staff_role: parsed.data.role,
    }).select("id,first_name,last_name,email,staff_role,is_active,created_at").single();
    if (error) return NextResponse.json({ error: error.code === "23505" ? "staff_member_already_registered" : "staff_save_failed" }, { status: error.code === "23505" ? 409 : 503, headers: noStore });
    return NextResponse.json({ staff: data }, { status: 201, headers: noStore });
  } catch {
    return NextResponse.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function DELETE(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return NextResponse.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "invalid_body" }, { status: 400, headers: noStore }); }
  const parsed = idSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "invalid_staff_member" }, { status: 400, headers: noStore });
  try {
    const context = await getOwnerContext();
    if ("response" in context) return context.response;
    const { data, error } = await context.supabase.from("vendor_staff")
      .update({ is_active: false })
      .eq("id", parsed.data.id)
      .eq("vendor_id", context.vendor.id)
      .eq("is_active", true)
      .select("id")
      .maybeSingle();
    if (error) return NextResponse.json({ error: "staff_revoke_failed" }, { status: 503, headers: noStore });
    if (!data) return NextResponse.json({ error: "staff_member_not_found" }, { status: 404, headers: noStore });
    return NextResponse.json({ id: data.id }, { headers: noStore });
  } catch {
    return NextResponse.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

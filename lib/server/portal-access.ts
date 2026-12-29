import { createSupabaseServerClient } from "../supabase/server";

export type VendorRole = "owner" | "manager" | "cashier_orders" | "catalog_clerk" | "dispatch_handoff" | "technician";
export type VendorContext = {
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  userId: string;
  vendorId: string;
  role: VendorRole;
};

const noStore = { "cache-control": "no-store" };

export async function getVendorContext(): Promise<VendorContext | Response> {
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return Response.json({ error: "authentication_required" }, { status: 401, headers: noStore });
  const { data: owned, error: ownerError } = await supabase.from("vendors")
    .select("id").eq("owner_id", user.id).maybeSingle();
  if (ownerError) return Response.json({ error: "vendor_access_unavailable" }, { status: 503, headers: noStore });
  if (owned) return { supabase, userId: user.id, vendorId: owned.id, role: "owner" };

  const { data: staff, error: staffError } = await supabase.from("vendor_staff")
    .select("vendor_id,staff_role").eq("user_id", user.id).eq("is_active", true).maybeSingle();
  if (staffError) return Response.json({ error: "vendor_access_unavailable" }, { status: 503, headers: noStore });
  if (!staff) return Response.json({ error: "vendor_access_denied" }, { status: 403, headers: noStore });
  return {
    supabase,
    userId: user.id,
    vendorId: staff.vendor_id,
    role: staff.staff_role as VendorRole,
  };
}

export async function getDriverContext(): Promise<{
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  userId: string;
} | Response> {
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return Response.json({ error: "authentication_required" }, { status: 401, headers: noStore });
  return { supabase, userId: user.id };
}

export async function getBuyerContext(): Promise<{
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  userId: string;
} | Response> {
  return getDriverContext();
}

export function isResponse(value: unknown): value is Response {
  return value instanceof Response;
}

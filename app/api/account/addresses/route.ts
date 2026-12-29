import { z } from "zod";
import { isSameOriginSubmission } from "../../../../lib/server/early-access.ts";
import { createBuyerAddressSchema, patchBuyerAddressSchema } from "../../../../lib/server/buyer-addresses.ts";
import { createSupabaseServerClient } from "../../../../lib/supabase/server";

export const dynamic = "force-dynamic";
const noStore = { "cache-control": "no-store" };
export async function GET(): Promise<Response> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return Response.json({ error: "authentication_required" }, { status: 401, headers: noStore });
    const { data, error } = await supabase.from("buyer_addresses")
      .select("id,label,province,district,street_address,landmark_notes,latitude,longitude,handover_preference,is_default")
      .eq("user_id", user.id)
      .order("is_default", { ascending: false })
      .order("created_at", { ascending: false });
    if (error) return Response.json({ error: "address_list_failed" }, { status: 503, headers: noStore });
    return Response.json({ addresses: data ?? [] }, { headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore }); }
  const parsed = createBuyerAddressSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_address" }, { status: 400, headers: noStore });
  try {
    const supabase = await createSupabaseServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return Response.json({ error: "authentication_required" }, { status: 401, headers: noStore });
    const { data, error } = await supabase.from("buyer_addresses").insert({
      user_id: user.id,
      label: parsed.data.label,
      province: parsed.data.province,
      district: parsed.data.district,
      street_address: parsed.data.streetAddress,
      landmark_notes: parsed.data.landmarkNotes,
      latitude: parsed.data.latitude,
      longitude: parsed.data.longitude,
      handover_preference: parsed.data.handoverPreference,
      is_default: false,
    }).select("id").single();
    if (error) return Response.json({ error: "address_save_failed" }, { status: 503, headers: noStore });
    if (parsed.data.isDefault) {
      const { error: defaultError } = await supabase.rpc("set_buyer_default_address", { p_address_id: data.id });
      if (defaultError) {
        const { error: cleanupError } = await supabase.from("buyer_addresses").delete()
          .eq("id", data.id).eq("user_id", user.id);
        if (cleanupError) console.error("Could not clean up address after default selection failed", cleanupError.message);
        return Response.json({ error: "default_address_update_failed" }, { status: 503, headers: noStore });
      }
    }
    return Response.json({ id: data.id }, { status: 201, headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function DELETE(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore }); }
  const parsed = z.object({ id: z.string().uuid() }).strict().safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_address" }, { status: 400, headers: noStore });
  try {
    const supabase = await createSupabaseServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return Response.json({ error: "authentication_required" }, { status: 401, headers: noStore });
    const { data, error } = await supabase.from("buyer_addresses").delete()
      .eq("id", parsed.data.id).eq("user_id", user.id).select("id").maybeSingle();
    if (error) return Response.json({ error: "address_delete_failed" }, { status: 503, headers: noStore });
    if (!data) return Response.json({ error: "address_not_found" }, { status: 404, headers: noStore });
    return Response.json({ id: data.id }, { headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function PATCH(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore }); }
  const parsed = patchBuyerAddressSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_address" }, { status: 400, headers: noStore });
  try {
    const supabase = await createSupabaseServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return Response.json({ error: "authentication_required" }, { status: 401, headers: noStore });
    if (parsed.data.action === "default") {
      const { error } = await supabase.rpc("set_buyer_default_address", { p_address_id: parsed.data.id });
      if (error) {
        const notFound = error.message.includes("buyer_address_not_found");
        return Response.json({ error: notFound ? "address_not_found" : "default_address_update_failed" }, {
          status: notFound ? 404 : 503,
          headers: noStore,
        });
      }
      return Response.json({ id: parsed.data.id, isDefault: true }, { headers: noStore });
    }
    const { id, action: _action, ...address } = parsed.data;
    const { data, error } = await supabase.from("buyer_addresses").update({
      label: address.label,
      province: address.province,
      district: address.district,
      street_address: address.streetAddress,
      landmark_notes: address.landmarkNotes,
      latitude: address.latitude,
      longitude: address.longitude,
      handover_preference: address.handoverPreference,
    }).eq("id", id).eq("user_id", user.id).select("id").maybeSingle();
    if (error) return Response.json({ error: "address_update_failed" }, { status: 503, headers: noStore });
    if (!data) return Response.json({ error: "address_not_found" }, { status: 404, headers: noStore });
    return Response.json({ id: data.id }, { headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

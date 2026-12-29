import { z } from "zod";
import { isSameOriginSubmission } from "../../../../lib/server/early-access.ts";
import { createSupabaseServerClient } from "../../../../lib/supabase/server";
import { isValidSouthAfricanId } from "../../../../lib/sa-id";

export const dynamic = "force-dynamic";
const bodySchema = z.object({
  firstName: z.string().trim().min(1).max(60),
  lastName: z.string().trim().min(1).max(60),
  displayName: z.string().trim().min(2).max(160),
  district: z.string().trim().min(2).max(120),
  phone: z.string().trim().min(10).max(25),
  nationalId: z.string().refine(isValidSouthAfricanId, "invalid_south_african_id"),
  category: z.enum(["kotas", "spaza", "hardware", "pharmacy", "services"]),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  identityDocumentType: z.enum(["smart_id", "drivers_licence"]),
  identityFrontPath: z.string().min(1).max(500),
  identityBackPath: z.string().max(500).nullable(),
  bankProofPath: z.string().min(1).max(500),
}).strict();

export async function POST(request: Request): Promise<Response> {
  const headers = { "cache-control": "no-store" };
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "invalid_body" }, { status: 400, headers });
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_details" }, { status: 400, headers });
  try {
    const supabase = await createSupabaseServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return Response.json({ error: "authentication_required" }, { status: 401, headers });
    const fullName = `${parsed.data.firstName} ${parsed.data.lastName}`.trim();
    const { error: profileError } = await supabase.from("profiles")
      .update({ full_name: fullName, display_name: fullName.slice(0, 120), phone: parsed.data.phone })
      .eq("id", user.id);
    if (profileError) return Response.json({ error: "profile_update_failed" }, { status: 503, headers });
    const { data, error } = await supabase.rpc("submit_vendor_application", {
      p_display_name: parsed.data.displayName,
      p_district: parsed.data.district,
      p_latitude: parsed.data.latitude,
      p_longitude: parsed.data.longitude,
      p_phone: parsed.data.phone,
      p_national_id: parsed.data.nationalId,
      p_category: parsed.data.category,
      p_identity_document_type: parsed.data.identityDocumentType,
      p_identity_front_path: parsed.data.identityFrontPath,
      p_identity_back_path: parsed.data.identityBackPath,
      p_bank_proof_path: parsed.data.bankProofPath,
    });
    if (error) {
      const conflict = error.message.includes("vendor_profile_exists");
      return Response.json({ error: conflict ? "vendor_profile_exists" : "service_unavailable" }, { status: conflict ? 409 : 503, headers });
    }
    return Response.json({ vendorId: data, status: "pending_review" }, { status: 201, headers });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers });
  }
}

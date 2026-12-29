import { z } from "zod";
import { isSameOriginSubmission } from "../../../../lib/server/early-access.ts";
import { createSupabaseServerClient } from "../../../../lib/supabase/server";
import { isValidSouthAfricanId } from "../../../../lib/sa-id";

export const dynamic = "force-dynamic";
const schema = z.object({
  firstName: z.string().trim().min(1).max(60),
  lastName: z.string().trim().min(1).max(60),
  phone: z.string().trim().min(10).max(25),
  nationalId: z.string().refine(isValidSouthAfricanId, "invalid_south_african_id"),
  district: z.string().trim().min(2).max(120),
  vehicleClass: z.enum(["bicycle", "motorbike", "car", "bakkie", "truck"]),
  identityDocumentType: z.enum(["smart_id", "drivers_licence"]),
  identityFrontPath: z.string().min(1).max(500),
  identityBackPath: z.string().max(500).nullable(),
  bankProofPath: z.string().min(1).max(500),
}).strict();

export async function POST(request: Request): Promise<Response> {
  const headers = { "cache-control": "no-store" };
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400, headers }); }
  const parsed = schema.safeParse(body);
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
    const maxVolumeByClass = { bicycle: 40, motorbike: 100, car: 400, bakkie: 2000, truck: 10000 } as const;
    const { error } = await supabase.rpc("submit_driver_application", {
      p_vehicle_class: parsed.data.vehicleClass,
      p_max_volume_l: maxVolumeByClass[parsed.data.vehicleClass],
      p_district: parsed.data.district,
      p_phone: parsed.data.phone,
      p_national_id: parsed.data.nationalId,
      p_identity_document_type: parsed.data.identityDocumentType,
      p_identity_front_path: parsed.data.identityFrontPath,
      p_identity_back_path: parsed.data.identityBackPath,
      p_bank_proof_path: parsed.data.bankProofPath,
    });
    if (error) {
      const alreadyExists = error.message.includes("driver_profile_exists");
      return Response.json(
        { error: alreadyExists ? "profile_exists" : "service_unavailable" },
        { status: alreadyExists ? 409 : 503, headers },
      );
    }
    return Response.json({ status: "pending_review" }, { status: 201, headers });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers });
  }
}

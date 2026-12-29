import { corridorLocationSchema, corridorSubmissionSchema } from "../../../../lib/server/corridor-submissions.ts";
import { isSameOriginSubmission } from "../../../../lib/server/early-access.ts";
import { createSupabaseServerClient } from "../../../../lib/supabase/server";

export const dynamic = "force-dynamic";
const noStore = { "cache-control": "no-store" };

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const townName = url.searchParams.get("town")?.trim() ?? "";
  const provinceName = url.searchParams.get("province")?.trim() ?? "";
  const parsedLocation = corridorLocationSchema.safeParse({
    townName,
    provinceName,
  });
  if (!parsedLocation.success) {
    return Response.json({ error: "invalid_location" }, { status: 400, headers: noStore });
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data: province, error: provinceError } = await supabase.from("provinces")
      .select("code")
      .eq("name", parsedLocation.data.provinceName)
      .maybeSingle();
    if (provinceError) return Response.json({ error: "corridors_unavailable" }, { status: 503, headers: noStore });
    if (!province) return Response.json({ corridors: [] }, { headers: noStore });

    const { data: town, error: townError } = await supabase.from("towns")
      .select("id")
      .eq("province_code", province.code)
      .eq("name", parsedLocation.data.townName)
      .eq("is_verified", true)
      .maybeSingle();
    if (townError) return Response.json({ error: "corridors_unavailable" }, { status: 503, headers: noStore });
    if (!town) return Response.json({ corridors: [] }, { headers: noStore });

    const { data: corridors, error: corridorError } = await supabase.from("corridors")
      .select("id,name")
      .eq("town_id", town.id)
      .eq("is_verified", true)
      .order("name");
    if (corridorError) return Response.json({ error: "corridors_unavailable" }, { status: 503, headers: noStore });
    return Response.json({ corridors: corridors ?? [] }, { headers: noStore });
  } catch {
    return Response.json({ error: "corridors_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) {
    return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore });
  }
  const parsed = corridorSubmissionSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_corridor" }, { status: 400, headers: noStore });

  try {
    const supabase = await createSupabaseServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return Response.json({ error: "authentication_required" }, { status: 401, headers: noStore });
    const { data, error } = await supabase.rpc("submit_custom_corridor", {
      p_town_name: parsed.data.townName,
      p_province_name: parsed.data.provinceName,
      p_corridor_name: parsed.data.corridorName,
    });
    if (error) {
      if (error.message.includes("corridor_already_exists")) {
        return Response.json({ error: "corridor_already_exists" }, { status: 409, headers: noStore });
      }
      if (error.message.includes("province_not_found")) {
        return Response.json({ error: "invalid_province" }, { status: 400, headers: noStore });
      }
      if (error.message.includes("authentication_required")) {
        return Response.json({ error: "authentication_required" }, { status: 401, headers: noStore });
      }
      if (error.message.includes("invalid_")) {
        return Response.json({ error: "invalid_corridor" }, { status: 400, headers: noStore });
      }
      return Response.json({ error: "corridor_submission_failed" }, { status: 503, headers: noStore });
    }
    return Response.json({ submission: data }, { status: 201, headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

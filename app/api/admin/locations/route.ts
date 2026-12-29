import { z } from "zod";
import { isSameOriginSubmission } from "../../../../lib/server/early-access.ts";
import { requireAdminApi } from "../../../../lib/server/admin-api.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const noStore = { "cache-control": "no-store" };

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("approve_town"), id: z.string().uuid() }).strict(),
  z.object({ action: z.literal("reject_town"), id: z.string().uuid() }).strict(),
  z.object({ action: z.literal("approve_centre"), id: z.string().uuid() }).strict(),
  z.object({ action: z.literal("reject_centre"), id: z.string().uuid() }).strict(),
  z.object({ action: z.literal("approve_corridor"), id: z.string().uuid() }).strict(),
  z.object({ action: z.literal("reject_corridor"), id: z.string().uuid() }).strict(),
]);

export async function GET(): Promise<Response> {
  const context = await requireAdminApi();
  if (context instanceof Response) return context;
  const [
    { data: towns, error: townError },
    { data: centres, error: centreError },
    { data: corridors, error: corridorError },
  ] = await Promise.all([
    context.supabase.from("towns").select("id,name,province_code,latitude,longitude,submitted_by_vendor_id,created_at").eq("is_custom_submission", true).eq("is_verified", false),
    context.supabase.from("shopping_centres").select("id,town_id,name,latitude,longitude,submitted_by_vendor_id,created_at").eq("is_custom_submission", true).eq("is_verified", false),
    context.supabase.from("corridors").select("id,town_id,name,latitude,longitude,submitted_by_user_id,created_at").eq("is_custom_submission", true).eq("is_verified", false),
  ]);
  if (townError || centreError || corridorError) {
    return Response.json({ error: "custom_locations_unavailable" }, { status: 503, headers: noStore });
  }
  const townIds = [...new Set((corridors ?? []).map((corridor) => corridor.town_id))];
  const { data: corridorTowns, error: corridorTownError } = townIds.length
    ? await context.supabase.from("towns").select("id,name,province_code").in("id", townIds)
    : { data: [], error: null };
  if (corridorTownError) {
    return Response.json({ error: "custom_locations_unavailable" }, { status: 503, headers: noStore });
  }
  const townById = new Map((corridorTowns ?? []).map((town) => [town.id, town]));
  return Response.json({
    towns: towns ?? [],
    shoppingCentres: centres ?? [],
    corridors: (corridors ?? []).map((corridor) => ({
      ...corridor,
      town: townById.get(corridor.town_id) ?? null,
    })),
  }, { headers: noStore });
}

export async function PATCH(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore }); }
  const parsed = actionSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_location_action" }, { status: 400, headers: noStore });
  const context = await requireAdminApi();
  if (context instanceof Response) return context;

  if (parsed.data.action.endsWith("_corridor")) {
    const { error } = await context.supabase.rpc("review_custom_corridor", {
      p_corridor_id: parsed.data.id,
      p_approved: parsed.data.action === "approve_corridor",
    });
    if (error) {
      return Response.json({ error: "corridor_location_review_failed" }, { status: 503, headers: noStore });
    }
  } else if (parsed.data.action.endsWith("_town")) {
    const approved = parsed.data.action === "approve_town";
    const { error } = await context.supabase.from("towns").update({
      is_verified: approved,
      is_active_launch_corridor: approved,
    }).eq("id", parsed.data.id);
    if (!approved && !error) await context.supabase.from("towns").delete().eq("id", parsed.data.id);
    if (error) return Response.json({ error: "town_location_review_failed" }, { status: 503, headers: noStore });
  } else {
    const approved = parsed.data.action === "approve_centre";
    const { error } = await context.supabase.from("shopping_centres").update({ is_verified: approved }).eq("id", parsed.data.id);
    if (!approved && !error) await context.supabase.from("shopping_centres").delete().eq("id", parsed.data.id);
    if (error) return Response.json({ error: "centre_location_review_failed" }, { status: 503, headers: noStore });
  }
  return Response.json({ ok: true }, { headers: noStore });
}

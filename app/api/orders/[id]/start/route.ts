import { isSameOriginSubmission } from "../../../../../lib/server/early-access.ts";
import { createSupabaseServerClient } from "../../../../../lib/supabase/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const headers = { "cache-control": "no-store" };
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers });
  const { id } = await context.params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return Response.json({ error: "invalid_order_id" }, { status: 400, headers });
  }
  try {
    const supabase = await createSupabaseServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return Response.json({ error: "authentication_required" }, { status: 401, headers });
    const { data, error } = await supabase.rpc("start_assigned_delivery", { p_order_id: id });
    if (error) return Response.json({ error: "service_unavailable" }, { status: 503, headers });
    const result = data as { ok?: boolean; code?: string };
    if (!result.ok) return Response.json({ error: result.code ?? "order_unavailable" }, { status: 409, headers });
    return Response.json({ status: "in_progress" }, { headers });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers });
  }
}

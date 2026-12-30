import { createSupabaseServerClient } from "../../../../lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("marketplace_categories")
      .select("id,slug,name,is_department,parent_id,sort_order")
      .eq("status", "active")
      .order("sort_order", { ascending: true });
    if (error) return Response.json([], { status: 503, headers: { "cache-control": "no-store" } });
    return Response.json(data ?? [], { headers: { "cache-control": "public, max-age=60, stale-while-revalidate=300" } });
  } catch {
    return Response.json([], { status: 503, headers: { "cache-control": "no-store" } });
  }
}

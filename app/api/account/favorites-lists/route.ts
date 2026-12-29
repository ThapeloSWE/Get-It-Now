import { z } from "zod";
import { isSameOriginSubmission } from "../../../../lib/server/early-access.ts";
import { getBuyerContext, isResponse } from "../../../../lib/server/portal-access.ts";

export const dynamic = "force-dynamic";
const noStore = { "cache-control": "no-store" };
const itemSchema = z.object({ catalogItemId: z.string().uuid(), quantity: z.number().int().min(1).max(99) }).strict();
const createSchema = z.object({
  listType: z.enum(["favorite_store", "shopping_list"]),
  name: z.string().trim().min(1).max(120),
  vendorId: z.string().uuid().nullable().optional(),
  items: z.array(itemSchema).max(100).default([]),
}).strict().refine((value) =>
  value.listType === "favorite_store"
    ? value.vendorId !== null && value.vendorId !== undefined
    : value.vendorId === null || value.vendorId === undefined,
);

export async function GET(): Promise<Response> {
  try {
    const context = await getBuyerContext();
    if (isResponse(context)) return context;
    const { data, error } = await context.supabase.from("buyer_favorites_and_lists")
      .select("id,list_type,name,vendor_id,items,created_at").eq("user_id", context.userId)
      .order("created_at", { ascending: false }).limit(200);
    if (error) return Response.json({ error: "favorites_unavailable" }, { status: 503, headers: noStore });
    return Response.json({ lists: data ?? [] }, { headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore }); }
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_favorite_or_list" }, { status: 400, headers: noStore });
  try {
    const context = await getBuyerContext();
    if (isResponse(context)) return context;
    if (parsed.data.vendorId) {
      const { data: vendor, error } = await context.supabase.from("vendors").select("id")
        .eq("id", parsed.data.vendorId).eq("status", "active").maybeSingle();
      if (error) return Response.json({ error: "store_unavailable" }, { status: 503, headers: noStore });
      if (!vendor) return Response.json({ error: "store_not_found" }, { status: 404, headers: noStore });
    }
    const { data, error } = await context.supabase.from("buyer_favorites_and_lists").insert({
      user_id: context.userId,
      list_type: parsed.data.listType,
      name: parsed.data.name,
      vendor_id: parsed.data.vendorId ?? null,
      items: parsed.data.items,
    }).select("id,list_type,name,vendor_id,items,created_at").single();
    if (error) return Response.json({ error: error.code === "23505" ? "store_already_favorited" : "favorite_save_failed" }, { status: error.code === "23505" ? 409 : 503, headers: noStore });
    return Response.json({ list: data }, { status: 201, headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function DELETE(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore }); }
  const parsed = z.object({ id: z.string().uuid() }).strict().safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_favorite_or_list" }, { status: 400, headers: noStore });
  try {
    const context = await getBuyerContext();
    if (isResponse(context)) return context;
    const { data, error } = await context.supabase.from("buyer_favorites_and_lists").delete()
      .eq("id", parsed.data.id).eq("user_id", context.userId).select("id").maybeSingle();
    if (error) return Response.json({ error: "favorite_delete_failed" }, { status: 503, headers: noStore });
    if (!data) return Response.json({ error: "favorite_not_found" }, { status: 404, headers: noStore });
    return Response.json({ id: data.id }, { headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

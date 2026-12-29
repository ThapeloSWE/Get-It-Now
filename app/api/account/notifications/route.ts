import { z } from "zod";
import { getBuyerContext, isResponse } from "../../../../lib/server/portal-access.ts";
import { isSameOriginSubmission } from "../../../../lib/server/early-access.ts";

export const dynamic = "force-dynamic";
const noStore = { "cache-control": "no-store" };
const updateSchema = z.union([
  z.object({ id: z.string().uuid() }).strict(),
  z.object({ markAllRead: z.literal(true) }).strict(),
]);

export async function GET(): Promise<Response> {
  try {
    const context = await getBuyerContext();
    if (isResponse(context)) return context;
    const { data, error } = await context.supabase.from("notifications")
      .select("id,title,body,kind,link,read_at,created_at")
      .eq("user_id", context.userId)
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) return Response.json({ error: "notifications_unavailable" }, { status: 503, headers: noStore });
    return Response.json({ notifications: data ?? [] }, { headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function PATCH(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) {
    return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  }
  let body: unknown;
  try { body = await request.json(); } catch {
    return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore });
  }
  const parsed = updateSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_notification_update" }, { status: 400, headers: noStore });
  try {
    const context = await getBuyerContext();
    if (isResponse(context)) return context;
    let query = context.supabase.from("notifications").update({ read_at: new Date().toISOString() })
      .eq("user_id", context.userId);
    if ("id" in parsed.data) query = query.eq("id", parsed.data.id);
    else query = query.is("read_at", null);
    const { error } = await query;
    if (error) return Response.json({ error: "notification_update_failed" }, { status: 503, headers: noStore });
    return Response.json({ updated: true }, { headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

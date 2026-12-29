import { z } from "zod";
import { isSameOriginSubmission } from "../../../../lib/server/early-access.ts";
import { createSupabaseServerClient } from "../../../../lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const noStore = { "cache-control": "no-store" };
const messageSchema = z.object({
  body: z.string().trim().min(1).max(2000),
  attachmentPath: z.string().max(300).optional(),
  quickReplyTag: z.enum(["gate", "stock_swap", "five_minutes", "landmark"]).optional(),
}).strict();
const readSchema = z.object({ action: z.literal("mark_read") }).strict();
interface RouteContext { params: Promise<{ threadId: string }> }

async function getClient() {
  try {
    const supabase = await createSupabaseServerClient();
    const { data: { user }, error } = await supabase.auth.getUser();
    if (error || !user) return Response.json({ error: "authentication_required" }, { status: 401, headers: noStore });
    return { supabase, user };
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

export async function GET(_request: Request, { params }: RouteContext): Promise<Response> {
  const { threadId } = await params;
  if (!z.string().uuid().safeParse(threadId).success) return Response.json({ error: "invalid_thread_id" }, { status: 400, headers: noStore });
  const context = await getClient();
  if (context instanceof Response) return context;
  const { data: thread, error: threadError } = await context.supabase.from("order_chat_threads")
    .select("id,order_id,booking_id,channel_type,buyer_id,vendor_id,driver_id,is_locked,locked_at,created_at")
    .eq("id", threadId).single();
  if (threadError || !thread) return Response.json({ error: "chat_thread_not_found" }, { status: 404, headers: noStore });
  const { data: messages, error: messagesError } = await context.supabase.from("order_chat_messages")
    .select("id,thread_id,sender_id,sender_role,body,attachment_url,quick_reply_tag,read_at,created_at")
    .eq("thread_id", threadId).order("created_at", { ascending: true }).limit(100);
  if (messagesError) return Response.json({ error: "chat_messages_unavailable" }, { status: 503, headers: noStore });
  const { data: whatsappPhone, error: contactError } = await context.supabase.rpc(
    "get_order_chat_whatsapp_contact",
    { p_thread_id: threadId },
  );
  if (contactError) return Response.json({ error: "chat_contact_unavailable" }, { status: 503, headers: noStore });
  const { error: readError } = await context.supabase.rpc("mark_order_chat_messages_read", { p_thread_id: threadId });
  if (readError) return Response.json({ error: "chat_read_update_failed" }, { status: 503, headers: noStore });
  return Response.json({ thread, messages: messages ?? [], whatsappPhone: typeof whatsappPhone === "string" ? whatsappPhone : null }, { headers: noStore });
}

export async function POST(request: Request, { params }: RouteContext): Promise<Response> {
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  const { threadId } = await params;
  if (!z.string().uuid().safeParse(threadId).success) return Response.json({ error: "invalid_thread_id" }, { status: 400, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore }); }
  const parsed = messageSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_chat_message" }, { status: 400, headers: noStore });
  const context = await getClient();
  if (context instanceof Response) return context;
  const attachmentPattern = new RegExp(
    `^${threadId}/${context.user.id}/[A-Za-z0-9._-]+$`,
  );
  if (parsed.data.attachmentPath && !attachmentPattern.test(parsed.data.attachmentPath)) {
    return Response.json({ error: "invalid_chat_attachment" }, { status: 400, headers: noStore });
  }
  const { data, error } = await context.supabase.rpc("send_order_chat_message", {
    p_thread_id: threadId,
    p_body: parsed.data.body,
    p_attachment_url: parsed.data.attachmentPath ?? null,
    p_quick_reply_tag: parsed.data.quickReplyTag ?? null,
  });
  if (error) {
    const code = error.message.match(/(chat_thread_not_found|chat_participant_required|invalid_chat_message|invalid_quick_reply_tag|invalid_chat_attachment)/)?.[1];
    return Response.json({ error: code ?? "chat_send_failed" }, { status: code === "chat_participant_required" ? 403 : code ? 400 : 503, headers: noStore });
  }
  if (data && typeof data === "object" && "code" in data && data.code === "thread_locked") {
    return Response.json({ error: "thread_locked" }, { status: 409, headers: noStore });
  }
  return Response.json({ result: data }, { status: 201, headers: noStore });
}

export async function PATCH(request: Request, { params }: RouteContext): Promise<Response> {
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  const { threadId } = await params;
  if (!z.string().uuid().safeParse(threadId).success) return Response.json({ error: "invalid_thread_id" }, { status: 400, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore }); }
  if (!readSchema.safeParse(body).success) return Response.json({ error: "invalid_action" }, { status: 400, headers: noStore });
  const context = await getClient();
  if (context instanceof Response) return context;
  const { data, error } = await context.supabase.rpc("mark_order_chat_messages_read", { p_thread_id: threadId });
  if (error) return Response.json({ error: "chat_read_update_failed" }, { status: 503, headers: noStore });
  return Response.json({ updated: data }, { headers: noStore });
}

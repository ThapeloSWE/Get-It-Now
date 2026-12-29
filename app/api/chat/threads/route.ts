import { z } from "zod";
import { isSameOriginSubmission } from "../../../../lib/server/early-access.ts";
import { createSupabaseServerClient } from "../../../../lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const noStore = { "cache-control": "no-store" };
const threadSchema = z.object({
  orderId: z.string().uuid().optional(),
  bookingId: z.string().uuid().optional(),
  channelType: z.enum(["buyer_vendor", "buyer_driver", "vendor_driver", "admin_dispute"]),
}).strict().refine((value) => Number(Boolean(value.orderId)) + Number(Boolean(value.bookingId)) === 1);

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

export async function GET(request: Request): Promise<Response> {
  const context = await getClient();
  if (context instanceof Response) return context;
  const url = new URL(request.url);
  let query = context.supabase.from("order_chat_threads")
    .select("id,order_id,booking_id,channel_type,buyer_id,vendor_id,driver_id,is_locked,locked_at,created_at")
    .order("created_at", { ascending: false }).limit(100);
  const orderId = url.searchParams.get("orderId");
  const bookingId = url.searchParams.get("bookingId");
  if ((orderId && !z.string().uuid().safeParse(orderId).success)
    || (bookingId && !z.string().uuid().safeParse(bookingId).success)) {
    return Response.json({ error: "invalid_scope" }, { status: 400, headers: noStore });
  }
  if (orderId) query = query.eq("order_id", orderId);
  if (bookingId) query = query.eq("booking_id", bookingId);
  if (orderId && bookingId) return Response.json({ error: "invalid_scope" }, { status: 400, headers: noStore });
  const { data: threads, error } = await query;
  if (error) return Response.json({ error: "chat_threads_unavailable" }, { status: 503, headers: noStore });
  const threadIds = (threads ?? []).map((thread) => thread.id);
  const unreadByThread = new Map<string, number>();
  if (threadIds.length) {
    const { data: unread, error: unreadError } = await context.supabase
      .from("order_chat_messages").select("thread_id")
      .in("thread_id", threadIds).neq("sender_id", context.user.id).is("read_at", null).limit(1000);
    if (unreadError) return Response.json({ error: "chat_unread_count_unavailable" }, { status: 503, headers: noStore });
    for (const message of unread ?? []) unreadByThread.set(message.thread_id, (unreadByThread.get(message.thread_id) ?? 0) + 1);
  }
  return Response.json({
    threads: (threads ?? []).map((thread) => ({
      ...thread,
      unreadCount: unreadByThread.get(thread.id) ?? 0,
    })),
  }, { headers: noStore });
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore }); }
  const parsed = threadSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_chat_thread" }, { status: 400, headers: noStore });
  const context = await getClient();
  if (context instanceof Response) return context;
  const { data: threadId, error } = await context.supabase.rpc("get_or_create_order_chat_thread", {
    p_order_id: parsed.data.orderId ?? null,
    p_booking_id: parsed.data.bookingId ?? null,
    p_channel_type: parsed.data.channelType,
  });
  if (error || typeof threadId !== "string") {
    const code = error?.message.match(/(chat_order_not_found|chat_booking_not_found|chat_driver_not_assigned|booking_driver_chat_unavailable|chat_participant_required)/)?.[1];
    return Response.json({ error: code ?? "chat_thread_unavailable" }, { status: code ? 403 : 503, headers: noStore });
  }
  const { data: thread, error: threadError } = await context.supabase.from("order_chat_threads")
    .select("id,order_id,booking_id,channel_type,buyer_id,vendor_id,driver_id,is_locked,locked_at,created_at")
    .eq("id", threadId).single();
  if (threadError || !thread) return Response.json({ error: "chat_thread_unavailable" }, { status: 503, headers: noStore });
  return Response.json({ thread }, { status: 201, headers: noStore });
}

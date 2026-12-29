"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { createWhatsAppLink } from "../../lib/messaging/whatsapp-link";
import { createSupabaseBrowserClient } from "../../lib/supabase/browser";

type ChannelType = "buyer_vendor" | "buyer_driver" | "vendor_driver" | "admin_dispute";
type Message = {
  id: string;
  sender_id: string;
  sender_role: "buyer" | "vendor" | "driver" | "admin";
  body: string;
  attachment_url: string | null;
  quick_reply_tag: string | null;
  created_at: string;
};
type Thread = { id: string; is_locked: boolean; locked_at: string | null };
type Props = {
  orderId?: string;
  bookingId?: string;
  channels?: ChannelType[];
  whatsappPhone?: string;
  whatsappConsent?: boolean;
};

const quickReplies = [
  { tag: "gate", label: "I'm at the gate" },
  { tag: "stock_swap", label: "Item out of stock—swap for similar?" },
  { tag: "five_minutes", label: "5 mins away" },
  { tag: "landmark", label: "Please confirm landmark" },
] as const;
const roleLabel = { buyer: "Buyer", vendor: "Store", driver: "Driver", admin: "Admin" } as const;
const bucketName = "order-chat-attachments";

export function OrderChatDrawer({
  orderId,
  bookingId,
  channels = ["buyer_vendor"],
  whatsappPhone,
  whatsappConsent = false,
}: Props) {
  const [open, setOpen] = useState(false);
  const [channelType, setChannelType] = useState<ChannelType>(channels[0] ?? "buyer_vendor");
  const [thread, setThread] = useState<Thread | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [userId, setUserId] = useState("");
  const [whatsappPrompt, setWhatsappPrompt] = useState(false);
  const [contactPhone, setContactPhone] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const scopeQuery = orderId ? `orderId=${encodeURIComponent(orderId)}` : `bookingId=${encodeURIComponent(bookingId ?? "")}`;

  const refresh = useCallback(async (threadId: string, markRead = open) => {
    try {
      const response = await fetch(`/api/chat/${encodeURIComponent(threadId)}`, { cache: "no-store" });
      const payload = await response.json() as { thread?: Thread; messages?: Message[]; whatsappPhone?: string | null; error?: string };
      if (!response.ok || !payload.thread || !Array.isArray(payload.messages)) throw new Error(payload.error ?? "Chat messages could not be loaded.");
      const supabase = createSupabaseBrowserClient();
      const signedMessages = await Promise.all(payload.messages.map(async (message) => {
        if (!message.attachment_url) return message;
        const { data, error: signingError } = await supabase.storage.from(bucketName)
          .createSignedUrl(message.attachment_url, 3600);
        if (signingError || !data?.signedUrl) return message;
        return { ...message, attachment_url: data.signedUrl };
      }));
      setThread(payload.thread);
      setMessages(signedMessages);
      setContactPhone(payload.whatsappPhone ?? null);
      if (markRead) setUnreadCount(0);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Chat messages could not be loaded.");
    }
  }, [open]);

  const refreshUnread = useCallback(async () => {
    try {
      const response = await fetch(`/api/chat/threads?${scopeQuery}`, { cache: "no-store" });
      const payload = await response.json() as { threads?: Array<{ channel_type: ChannelType; unreadCount: number }> };
      if (!response.ok || !Array.isArray(payload.threads)) return;
      const selected = payload.threads.find((entry) => entry.channel_type === channelType);
      setUnreadCount(selected?.unreadCount ?? 0);
    } catch {
      // Realtime and the in-drawer polling remain available if unread refresh is offline.
    }
  }, [channelType, scopeQuery]);

  useEffect(() => {
    let active = true;
    void createSupabaseBrowserClient().auth.getUser().then(({ data }) => {
      if (active) setUserId(data.user?.id ?? "");
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (open || (!orderId && !bookingId)) return;
    void refreshUnread();
    const timer = window.setInterval(() => void refreshUnread(), 8000);
    return () => window.clearInterval(timer);
  }, [bookingId, open, orderId, refreshUnread]);

  useEffect(() => {
    if (!open || !thread) return;
    const supabase = createSupabaseBrowserClient();
    let channel: RealtimeChannel | null = null;
    try {
      channel = supabase.channel(`order-chat-${thread.id}`)
        .on("postgres_changes", {
          event: "*",
          schema: "public",
          table: "order_chat_messages",
          filter: `thread_id=eq.${thread.id}`,
        }, () => void refresh(thread.id))
        .subscribe();
    } catch {
      setError("Live chat is reconnecting. Messages will refresh automatically.");
    }
    const timer = window.setInterval(() => void refresh(thread.id), 8000);
    return () => {
      window.clearInterval(timer);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [open, refresh, thread]);

  async function openChat() {
    setOpen(true);
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/chat/threads", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...(orderId ? { orderId } : { bookingId }),
          channelType,
        }),
      });
      const payload = await response.json() as { thread?: Thread; error?: string };
      if (!response.ok || !payload.thread) throw new Error(payload.error ?? "Chat could not be opened.");
      setThread(payload.thread);
      await refresh(payload.thread.id, true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Chat could not be opened.");
    } finally {
      setLoading(false);
    }
  }

  async function sendMessage(body = draft, quickReplyTag?: string, attachmentPath?: string, alreadySending = false) {
    if (!thread || (sending && !alreadySending) || !body.trim()) return;
    setSending(true);
    setError("");
    try {
      const response = await fetch(`/api/chat/${encodeURIComponent(thread.id)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          body,
          ...(quickReplyTag ? { quickReplyTag } : {}),
          ...(attachmentPath ? { attachmentPath } : {}),
        }),
      });
      const payload = await response.json() as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Message could not be sent.");
      setDraft("");
      await refresh(thread.id, true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Message could not be sent.");
    } finally {
      setSending(false);
    }
  }

  async function uploadPhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !thread || !userId) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024) {
      setError("Choose a JPEG, PNG, or WebP image smaller than 5 MB.");
      return;
    }
    setSending(true);
    setError("");
    try {
      const extension = file.name.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
      const path = `${thread.id}/${userId}/${crypto.randomUUID()}.${extension}`;
      const supabase = createSupabaseBrowserClient();
      const { error: uploadError } = await supabase.storage.from(bucketName).upload(path, file, {
        contentType: file.type,
        upsert: false,
      });
      if (uploadError) throw new Error(uploadError.message);
      await sendMessage("Photo attachment", undefined, path, true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Photo could not be uploaded.");
      setSending(false);
    }
  }

  const sharedPhone = contactPhone ?? whatsappPhone;
  const whatsapp = sharedPhone
    ? createWhatsAppLink(sharedPhone, `Get It Now ${orderId ? "order" : "booking"} ${orderId ?? bookingId}`, whatsappConsent)
    : null;

  return <section className="order-chat">
    <button className="order-chat-trigger" type="button" onClick={() => open ? setOpen(false) : void openChat()}
      aria-expanded={open}>
      Message {channels.includes("buyer_driver") ? "participants" : "store"}
      {unreadCount > 0 && <span className="order-chat-unread" aria-label={`${unreadCount} unread messages`}>{unreadCount}</span>}
    </button>
    {open && <div className="order-chat-backdrop" role="presentation" onClick={() => setOpen(false)}>
      <section className="order-chat-drawer" role="dialog" aria-modal="true" aria-label="Order messages"
        onClick={(event) => event.stopPropagation()}>
        <header className="order-chat-header">
          <div><h2>Order messages</h2><p>Private in-app conversation</p></div>
          <button type="button" aria-label="Close messages" onClick={() => setOpen(false)}>×</button>
        </header>
        {channels.length > 1 && <label className="order-chat-channel">Conversation
          <select value={channelType} onChange={(event) => {
            setChannelType(event.target.value as ChannelType);
            setThread(null);
            setMessages([]);
          }}>
            {channels.map((channel) => <option key={channel} value={channel}>{channel.replace(/_/g, " ")}</option>)}
          </select>
        </label>}
        {!thread && !loading && <button className="portal-primary" type="button" onClick={() => void openChat()}>Open conversation</button>}
        <div className="order-chat-messages" aria-live="polite">
          {loading && <p role="status">Opening conversation…</p>}
          {messages.map((message) => <article className={`order-chat-message${message.sender_id === userId ? " own" : ""}`} key={message.id}>
            <header><strong>{roleLabel[message.sender_role]}</strong><time>{new Date(message.created_at).toLocaleTimeString()}</time></header>
            <p>{message.body}</p>
            {message.attachment_url && <a href={message.attachment_url} target="_blank" rel="noreferrer">
              <img src={message.attachment_url} alt="Shared order attachment" loading="lazy" />
            </a>}
          </article>)}
          {thread?.is_locked && <p className="order-chat-locked">This conversation is locked after fulfillment.</p>}
        </div>
        {error && <p className="order-chat-error" role="alert">{error}</p>}
        {thread && !thread.is_locked && <>
          <div className="order-chat-quick-replies" aria-label="Quick replies">
            {quickReplies.map((reply) => <button key={reply.tag} type="button" disabled={sending}
              onClick={() => void sendMessage(reply.label, reply.tag)}>{reply.label}</button>)}
          </div>
          <form className="order-chat-compose" onSubmit={(event) => { event.preventDefault(); void sendMessage(); }}>
            <input aria-label="Write a message" value={draft} maxLength={2000}
              onChange={(event) => setDraft(event.target.value)} placeholder="Write a message…" />
            <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(event) => void uploadPhoto(event)} />
            <button type="button" disabled={sending} onClick={() => fileInput.current?.click()} aria-label="Attach photo">Photo</button>
            <button type="submit" className="portal-primary" disabled={sending || !draft.trim()}>Send</button>
          </form>
        </>}
        {whatsapp && (whatsapp.url
          ? <a className="order-chat-whatsapp" href={whatsapp.url} target="_blank" rel="noreferrer">Open in WhatsApp</a>
          : whatsapp.requiresConsent
            ? <button className="order-chat-consent" type="button" onClick={() => setWhatsappPrompt(true)}>Enable WhatsApp links in settings</button>
            : null)}
        {whatsappPrompt && <p className="order-chat-consent-note" role="status">
          Turn on WhatsApp order updates in Account → App &amp; data preferences to use this fallback.
        </p>}
      </section>
    </div>}
  </section>;
}

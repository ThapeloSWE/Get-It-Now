"use client";

import { useEffect, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { createSupabaseBrowserClient } from "../lib/supabase/browser";
import { useLocale } from "./LocaleProvider";

type Toast = { id: string; title: string; body: string; link: string | null };

export function NotificationToastProvider() {
  const { t } = useLocale();
  const [toasts, setToasts] = useState<Toast[]>([]);

  useEffect(() => {
    let supabase: ReturnType<typeof createSupabaseBrowserClient>;
    try {
      supabase = createSupabaseBrowserClient();
    } catch (error) {
      console.warn("Realtime notifications are unavailable", error);
      return;
    }
    let channel: RealtimeChannel | null = null;
    let active = true;

    void supabase.auth.getUser().then((result) => {
      const user = result.data?.user ?? null;
      if (!active || !user) return;
      channel = supabase.channel(`notifications-${user.id}`)
        .on("postgres_changes", {
          event: "INSERT",
          schema: "public",
          table: "notifications",
          filter: `user_id=eq.${user.id}`,
        }, (payload) => {
          const notification = payload.new as { id: string; title: string; body: string; link: string | null };
          const toast: Toast = {
            id: notification.id,
            title: notification.title,
            body: notification.body,
            link: notification.link,
          };
          setToasts((current) => [toast, ...current].slice(0, 4));
          window.setTimeout(() => {
            setToasts((current) => current.filter((item) => item.id !== toast.id));
          }, 8000);
        })
        .subscribe();
    }).catch((error: unknown) => {
      if (active) console.warn("Realtime notification session could not be loaded", error);
    });

    return () => {
      active = false;
      if (channel) void supabase.removeChannel(channel);
    };
  }, []);

  if (toasts.length === 0) return null;
  return <aside className="notification-toast-stack" aria-live="polite" aria-label={t("pwa.toastLabel")}>
    {toasts.map((toast) => <article className="notification-toast" key={toast.id}>
      <strong>{toast.title}</strong>
      <p>{toast.body}</p>
      {toast.link && <a href={toast.link}>{t("pwa.viewUpdate")}</a>}
      <button type="button" aria-label={t("pwa.dismissNotification")} onClick={() =>
        setToasts((current) => current.filter((item) => item.id !== toast.id))
      }>×</button>
    </article>)}
  </aside>;
}

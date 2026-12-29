"use client";

import { useEffect, useState } from "react";
import { createSupabaseBrowserClient } from "../lib/supabase/browser";
import { useLocale } from "./LocaleProvider";
import type { TranslationKey } from "../lib/i18n";

type PwaStatus = TranslationKey
  | { key: TranslationKey; hint: TranslationKey }
  | { raw: string };

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

function base64UrlToBytes(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  const raw = atob(padded);
  return Uint8Array.from(raw, (character) => character.charCodeAt(0));
}

async function savePushSubscription(
  registration: ServiceWorkerRegistration,
  userId: string,
  supabase: ReturnType<typeof createSupabaseBrowserClient>,
): Promise<void> {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  if (!publicKey || !("PushManager" in window)) {
    throw new Error("Browser notifications are enabled, but order push is not configured yet.");
  }
  const existing = await registration.pushManager.getSubscription();
  const subscription = existing ?? await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: base64UrlToBytes(publicKey).buffer as ArrayBuffer,
  });
  const json = subscription.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
    throw new Error("The browser returned an incomplete push subscription.");
  }
  const { error } = await supabase.from("web_push_subscriptions").upsert({
    user_id: userId,
    endpoint: json.endpoint,
    p256dh: json.keys.p256dh,
    auth: json.keys.auth,
  }, { onConflict: "user_id,endpoint" });
  if (error) throw error;
}

export function PwaRegistration() {
  const { t } = useLocale();
  const [registration, setRegistration] = useState<ServiceWorkerRegistration | null>(null);
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null);
  const [iosInstall, setIosInstall] = useState(false);
  const [appInstalled, setAppInstalled] = useState(false);
  const [installSupportReady, setInstallSupportReady] = useState(false);
  const [appOptionsDismissed, setAppOptionsDismissed] = useState(true);
  const [installDismissed, setInstallDismissed] = useState(true);
  const [notificationDismissed, setNotificationDismissed] = useState(true);
  const [status, setStatus] = useState<PwaStatus | null>(null);

  useEffect(() => {
    try {
      setInstallDismissed(localStorage.getItem("get-it-install-dismissed") === "1");
      setNotificationDismissed(localStorage.getItem("get-it-notifications-dismissed") === "1");
      setAppOptionsDismissed(localStorage.getItem("get-it-app-options-dismissed") === "1");
    } catch (error) {
      console.warn("PWA prompt preferences could not be read", error);
      setAppOptionsDismissed(false);
    }

    const standalone = window.matchMedia("(display-mode: standalone)").matches
      || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
    setAppInstalled(standalone);
    setIosInstall(isIos && !standalone);
    setInstallSupportReady(true);

    const onInstallPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as InstallPromptEvent);
    };
    const onAppInstalled = () => {
      setAppInstalled(true);
      setInstallPrompt(null);
      setInstallDismissed(true);
      try { localStorage.setItem("get-it-install-dismissed", "1"); } catch (error) {
        console.warn("PWA install preference could not be saved", error);
      }
    };
    window.addEventListener("beforeinstallprompt", onInstallPrompt);
    window.addEventListener("appinstalled", onAppInstalled);
    if ("serviceWorker" in navigator) {
      if (process.env.NODE_ENV === "production") {
        void navigator.serviceWorker.register("/sw.js")
          .then(setRegistration)
          .catch((error: unknown) => console.error("service worker registration failed", error));
      } else {
        void navigator.serviceWorker.getRegistrations()
          .then((registrations) => Promise.all(registrations.map((item) => item.unregister())))
          .catch((error: unknown) => console.warn("development service workers could not be removed", error));
      }
    }
    return () => {
      window.removeEventListener("beforeinstallprompt", onInstallPrompt);
      window.removeEventListener("appinstalled", onAppInstalled);
    };
  }, []);

  useEffect(() => {
    if (!registration || typeof window === "undefined" || !("Notification" in window)
      || Notification.permission !== "granted" || !process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY) return;
    let active = true;
    let supabase: ReturnType<typeof createSupabaseBrowserClient>;
    try {
      supabase = createSupabaseBrowserClient();
    } catch (error) {
      console.error("push subscription client could not be created", error);
      return;
    }
    const subscribeForUser = async (userId: string) => {
      try {
        await savePushSubscription(registration, userId, supabase);
        if (active) setStatus("pwa.notificationsReady");
      } catch (error) {
        console.error("web push subscription failed", error);
        if (active) setStatus({ raw: error instanceof Error ? error.message : "Could not enable push notifications." });
      }
    };
    void supabase.auth.getUser().then(({ data, error }) => {
      if (error) throw error;
      if (active && data.user) void subscribeForUser(data.user.id);
    }).catch((error: unknown) => {
      if (active) console.error("push subscription session could not be loaded", error);
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_IN" && session?.user) void subscribeForUser(session.user.id);
    });
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [registration, t]);

  const canPromptNotifications = typeof window !== "undefined"
    && registration !== null
    && "Notification" in window
    && Notification.permission === "default";
  const showNotifications = canPromptNotifications && !notificationDismissed;
  const showInstall = installSupportReady && !appInstalled && !installDismissed;

  function dismissInstall() {
    setInstallDismissed(true);
    try { localStorage.setItem("get-it-install-dismissed", "1"); } catch (error) {
      console.warn("PWA install preference could not be saved", error);
    }
  }

  function dismissNotifications() {
    setNotificationDismissed(true);
    try { localStorage.setItem("get-it-notifications-dismissed", "1"); } catch (error) {
      console.warn("Notification preference could not be saved", error);
    }
  }

  function dismissAppOptions() {
    setAppOptionsDismissed(true);
    try { localStorage.setItem("get-it-app-options-dismissed", "1"); } catch (error) {
      console.warn("App options preference could not be saved", error);
    }
  }

  async function installApp() {
    if (!installPrompt) {
      const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
      setStatus(isIos ? "pwa.installIosHint" : "pwa.installMenuHint");
      return;
    }
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    setInstallPrompt(null);
    if (choice.outcome === "accepted") {
    setAppInstalled(true);
    dismissInstall();
    }
  }

  async function enableNotifications() {
    if (!registration || !("Notification" in window)) {
      setStatus("pwa.notificationsUnavailable");
      return;
    }
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        dismissNotifications();
        return;
      }
      dismissNotifications();
      if (!process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || !("PushManager" in window)) {
        setStatus("pwa.pushNotConfigured");
        return;
      }
      const supabase = createSupabaseBrowserClient();
      const { data: { user }, error: userError } = await supabase.auth.getUser();
      if (userError) throw userError;
      if (!user) {
        setStatus("pwa.notificationsSignIn");
        return;
      }
      await savePushSubscription(registration, user.id, supabase);
      setStatus("pwa.notificationsReady");
    } catch (error) {
      console.error("web push subscription failed", error);
      setStatus({ raw: error instanceof Error ? error.message : "Could not enable push notifications." });
    }
  }

  async function bookmarkSite() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      const isMobile = /android|iphone|ipad|ipod/i.test(navigator.userAgent);
      const isMac = /mac|iphone|ipad|ipod/i.test(navigator.platform);
      setStatus({
        key: "bookmark.linkCopied",
        hint: isMobile ? "bookmark.mobile" : isMac ? "bookmark.mac" : "bookmark.desktop",
      });
    } catch {
      setStatus("bookmark.browser");
    }
  }

  if (appOptionsDismissed) return null;

  return <aside className="pwa-prompt-strip" aria-label={t("pwa.appOptions")}>
    <button type="button" className="pwa-strip-dismiss" aria-label={t("pwa.dismissAppOptions")}
      onClick={dismissAppOptions}>×</button>
    {showInstall && <section className="pwa-prompt" aria-label={t("pwa.installLabel")}>
      <img className="pwa-logo-preview" src="/icon-192.png" alt="" width="44" height="44" />
      <div>
        <strong>{t("pwa.installTitle")}</strong>
        <p>{iosInstall ? t("pwa.iosInstall") : t("pwa.installDescription")}</p>
      </div>
      <button type="button" onClick={() => void installApp()}>{t("action.install")}</button>
      <button type="button" className="pwa-dismiss" aria-label={t("pwa.dismissInstall")} onClick={dismissInstall}>×</button>
    </section>}
    {showNotifications && <section className="pwa-prompt" aria-label={t("pwa.enableNotificationsLabel")}>
      <div><strong>{t("pwa.notificationTitle")}</strong><p>{t("pwa.notificationDescription")}</p></div>
      <button type="button" onClick={() => void enableNotifications()}>{t("action.enableNotifications")}</button>
      <button type="button" className="pwa-dismiss" aria-label={t("pwa.dismissNotifications")} onClick={dismissNotifications}>×</button>
    </section>}
    <section className="pwa-bookmark">
      <button type="button" onClick={() => void bookmarkSite()}>{t("action.bookmark")}</button>
      {canPromptNotifications && notificationDismissed && <button type="button" onClick={() => void enableNotifications()}>{t("action.enableNotifications")}</button>}
      {!appInstalled && installDismissed && <button type="button" onClick={() => void installApp()}>
        {t("action.install")}
      </button>}
      {status && <span role="status">{typeof status === "string"
        ? t(status)
        : "raw" in status ? status.raw : `${t(status.key)} ${t(status.hint)}`}</span>}
      {status && <button type="button" aria-label={t("pwa.dismissMessage")} onClick={() => setStatus(null)}>×</button>}
    </section>
  </aside>;
}

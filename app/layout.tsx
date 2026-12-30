import type { Metadata, Viewport } from "next";
import { PwaRegistration } from "../components/PwaRegistration";
import { NotificationToastProvider } from "../components/NotificationToastProvider";
import { LocaleProvider } from "../components/LocaleProvider";
import { GlobalPageNavigation } from "../components/GlobalPageNavigation";
import { MarketplaceFooter } from "../components/customer/MarketplaceFooter";
import { ActionLoadingObserver } from "../components/ActionLoadingObserver";
import { cookies } from "next/headers";
import { isLocale, localeHtmlLanguage } from "../lib/i18n";
import "./globals.css";

export const metadata: Metadata = {
  title: "Get It Now | Local Marketplace and Delivery",
  description: "Discover local vendors and get what you need delivered.",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    shortcut: "/favicon.ico",
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = { themeColor: "#09090B" };

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const cookieStore = await cookies();
  const cookieLocale = cookieStore.get("gin_locale")?.value;
  const locale = isLocale(cookieLocale) ? cookieLocale : "en";
  return (
    <html lang={localeHtmlLanguage(locale)} suppressHydrationWarning>
      <head>
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        <script dangerouslySetInnerHTML={{ __html: `try{document.documentElement.dataset.theme=localStorage.getItem("get-it-theme")==="dark"?"dark":"light"}catch{document.documentElement.dataset.theme="light"}` }} />
      </head>
      <body><LocaleProvider initialLocale={locale}><ActionLoadingObserver /><span id="top" className="sr-only" /><PwaRegistration /><NotificationToastProvider /><GlobalPageNavigation />{children}<MarketplaceFooter /></LocaleProvider></body>
    </html>
  );
}

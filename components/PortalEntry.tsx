"use client";

import Link from "next/link";
import { BrandLogo } from "./BrandLogo";
import { useLocale } from "./LocaleProvider";

type PortalKind = "buyer" | "vendor" | "driver";
type AdminState = "signin" | "access" | "mfa" | "unavailable";

const portalCopy = {
  buyer: {
    label: "portal.buyerLabel",
    title: "portal.buyerTitle",
    description: "portal.buyerDescription",
    action: "portal.buyerAction",
    href: "/login?next=%2Faccount",
  },
  vendor: {
    label: "portal.vendorLabel",
    title: "portal.vendorTitle",
    description: "portal.vendorDescription",
    action: "portal.vendorAction",
    href: "/login?next=%2Fvendor",
  },
  driver: {
    label: "portal.driverLabel",
    title: "portal.driverTitle",
    description: "portal.driverDescription",
    action: "portal.driverAction",
    href: "/login?next=%2Fdriver",
  },
} as const;

export function PortalEntry({ kind, unavailable = false }: { kind: PortalKind; unavailable?: boolean }) {
  const { t } = useLocale();
  const copy = portalCopy[kind];
  return <main className="portal-shell">
    <header className="portal-header">
      <Link href="/"><BrandLogo theme="dark" /></Link>
      <span>{t(copy.label)}</span>
    </header>
    <h1>{t(unavailable ? "portal.serviceUnavailableTitle" : copy.title)}</h1>
    <p>{t(unavailable ? "portal.serviceUnavailableDescription" : copy.description)}</p>
    {!unavailable && <Link className="cart-checkout-link" href={copy.href}>{t(copy.action)}</Link>}
  </main>;
}

export function AdminPortalEntry({ state }: { state: AdminState }) {
  const { t } = useLocale();
  const messages = {
    signin: ["portal.adminSignInTitle", "portal.adminSignInDescription"],
    access: ["portal.adminAccessTitle", "portal.adminAccessDescription"],
    mfa: ["portal.adminMfaTitle", "portal.adminMfaDescription"],
    unavailable: ["portal.adminUnavailableTitle", "portal.adminUnavailableDescription"],
  } as const;
  const [title, description] = messages[state];
  return <main className="admin-shell">
    <header className="admin-header">
      <Link href="/" className="admin-brand" aria-label={t("portal.homeLink")}><BrandLogo /></Link>
      <span className="admin-label">{t("portal.adminLabel")}</span>
    </header>
    <section className="admin-content">
      <div className="admin-gate-box">
        <p className="admin-eyebrow">{t("portal.adminRestricted")}</p>
        <h1>{t(title)}</h1>
        <p>{t(description)}</p>
      </div>
    </section>
  </main>;
}

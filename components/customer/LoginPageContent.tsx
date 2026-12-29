"use client";

import Link from "next/link";
import { BrandLogo } from "../BrandLogo";
import { useLocale } from "../LocaleProvider";
import { AccountAccessForm, type AccountAccessMode } from "./AccountAccessForm";
import type { SignupRole } from "../../lib/auth/redirects";

export function LoginPageContent({
  nextPath,
  initialMode,
  initialRole,
  hasAuthError,
}: Readonly<{
  nextPath: string;
  initialMode: AccountAccessMode;
  initialRole: SignupRole;
  hasAuthError: boolean;
}>) {
  const { t } = useLocale();
  const isAdmin = nextPath === "/admin";

  return (
    <main className="admin-shell login-shell login-page-shell">
      <header className="admin-header">
        <Link href="/" className="admin-brand" aria-label={t("portal.homeLink")}><BrandLogo /></Link>
        <span className="admin-label">{t("auth.secureLabel")}</span>
      </header>
      <section className="login-layout">
        <div className="login-content">
          <header className="login-heading">
            <h1>{isAdmin ? t("auth.adminTitle") : t("auth.accountTitle")}</h1>
            <p>{isAdmin ? t("auth.adminDescription") : t("auth.accountDescription")}</p>
          </header>
          <AccountAccessForm nextPath={nextPath} initialMode={initialMode} initialRole={initialRole}
            hasAuthError={hasAuthError} />
        </div>
        <aside className="login-hero account-access-aside">
          <div className="login-hero-logo"><BrandLogo theme="dark" /></div>
          <p className="admin-eyebrow">{t("auth.panelEyebrow")}</p>
          <h2>{t("auth.panelTitle")}</h2>
          <p>{t("auth.panelDescription")}</p>
          <ul>
            <li>{t("auth.protectionAuth")}</li>
            <li>{t("auth.protectionKyc")}</li>
            <li>{t("auth.protectionPin")}</li>
          </ul>
          <nav className="account-portal-links" aria-label={t("auth.linksLabel")}>
            <Link href="/stores">{t("auth.linkStorefront")}<span aria-hidden="true">→</span></Link>
            <Link href="/services">{t("auth.linkServices")}<span aria-hidden="true">→</span></Link>
            <Link href="/help">{t("auth.linkHelp")}<span aria-hidden="true">→</span></Link>
          </nav>
        </aside>
      </section>
    </main>
  );
}

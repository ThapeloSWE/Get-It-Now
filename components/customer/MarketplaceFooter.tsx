"use client";

import Link from "next/link";
import { OFFICIAL_SOCIAL_LINKS, OFFICIAL_WHATSAPP_LINK, OFFICIAL_WHATSAPP_NUMBER } from "../../lib/constants.ts";
import { useLocale, LocaleSwitcher } from "../LocaleProvider";
import { BrandLogo } from "../BrandLogo";
import { useTheme } from "../useTheme";

const serviceLinks = [
  ["services.categorySalon", "salon"],
  ["services.categoryCarwash", "carwash"],
  ["services.categoryHealth", "health"],
  ["services.categoryLaundry", "laundry"],
  ["services.categoryTyre", "tyre"],
  ["services.categoryCatering", "catering"],
  ["services.categoryGraphic", "graphic"],
  ["services.categoryLawyer", "lawyer"],
] as const;

export function MarketplaceFooter() {
  const { t } = useLocale();
  const { dark } = useTheme();

  return <footer className="marketplace-footer" data-theme={dark ? "dark" : "light"}>
    <div className="marketplace-footer-grid" aria-hidden="true" />
    <div className="marketplace-footer-glow" aria-hidden="true" />
    <div className="marketplace-footer-inner">
      <section className="marketplace-footer-cta">
        <div>
          <span className="marketplace-footer-badge">{t("footer.ctaBadge")}</span>
          <h2>{t("footer.ctaTitle")}</h2>
          <p>{t("footer.ctaDescription")}</p>
        </div>
        <div className="marketplace-footer-actions">
          <Link className="marketplace-footer-primary" href="/login?next=%2Fvendor%2Fonboarding&role=vendor&mode=signup">{t("footer.registerStore")}</Link>
          <Link className="marketplace-footer-secondary" href="/login?next=%2Fservices&role=vendor&mode=signup">{t("footer.registerService")}</Link>
        </div>
        <div className="marketplace-footer-trust">
          <span>{t("home.trustPin")}</span>
          <span>{t("home.cashless")}</span>
          <span>{t("footer.verified")}</span>
          <span>{t("footer.multiStore")}</span>
        </div>
      </section>

      <div className="marketplace-footer-main">
        <section className="marketplace-footer-brand">
          <Link href="/" aria-label={t("portal.homeLink")}><BrandLogo theme={dark ? "dark" : "light"} /></Link>
          <p>{t("footer.tagline")}</p>
          <a className="marketplace-footer-contact" href={OFFICIAL_WHATSAPP_LINK}
            target="_blank" rel="noreferrer">
            <span aria-hidden="true">◉</span>
            <span>{t("footer.whatsapp")}<strong>{OFFICIAL_WHATSAPP_NUMBER}</strong></span>
          </a>
        </section>
        <nav aria-label={t("footer.marketplace")}>
          <strong>{t("footer.marketplace")}</strong>
          <Link href="/about">About Us</Link>
          <Link href="/stores">{t("nav.stores")}</Link>
          <Link href="/stores?deals=1">{t("nav.deals")}</Link>
          <Link href="/services">{t("nav.services")}</Link>
          <Link href="/cart">{t("nav.cart")}</Link>
        </nav>
        <nav aria-label={t("footer.localServices")}>
          <strong>{t("footer.localServices")}</strong>
          {serviceLinks.map(([label, category]) =>
            <Link href={`/services?category=${category}`} key={category}>{t(label)}</Link>)}
        </nav>
        <nav aria-label={t("footer.earn")}>
          <strong>{t("footer.earn")}</strong>
          <Link href="/login?next=%2Fvendor%2Fonboarding&role=vendor&mode=signup">{t("footer.registerStore")}</Link>
          <Link href="/login?next=%2Fservices&role=vendor&mode=signup">{t("footer.registerService")}</Link>
          <Link href="/login?next=%2Fdriver&role=driver&mode=signup">{t("footer.driveDeliver")}</Link>
          <Link href="/account">{t("nav.account")}</Link>
        </nav>
        <nav aria-label={t("footer.support")}>
          <strong>{t("footer.support")}</strong>
          <Link href="/help#faq">{t("footer.faq")}</Link>
          <Link href="/help#contact">{t("footer.contact")}</Link>
          <Link href="/help#safety">{t("footer.safety")}</Link>
          <a href={OFFICIAL_SOCIAL_LINKS.instagram} target="_blank" rel="noreferrer">Instagram</a>
          <a href={OFFICIAL_SOCIAL_LINKS.facebook} target="_blank" rel="noreferrer">Facebook</a>
          <a href={OFFICIAL_SOCIAL_LINKS.tiktok} target="_blank" rel="noreferrer">TikTok</a>
        </nav>
      </div>

      <div className="marketplace-footer-utility">
        <div className="marketplace-footer-payments">
          <strong>{t("footer.payments")}</strong>
          <span>iKhokha</span><span>Ozow</span><span>{t("footer.wallet")}</span>
        </div>
        <LocaleSwitcher className="marketplace-footer-locale" />
      </div>

      <div className="marketplace-footer-baseline">
        <p className="marketplace-footer-wordmark" aria-hidden="true">GET IT NOW</p>
        <div className="marketplace-footer-legal">
          <span>{t("footer.copyright")}</span>
          <Link href="/legal/privacy">Privacy</Link>
          <Link href="/legal/terms">Terms</Link>
          <Link href="/legal/refund">Refund</Link>
          <Link href="/legal/delivery">Delivery</Link>
          <Link href="/legal/popia-paia">POPIA / PAIA</Link>
          <a href="#top">{t("footer.backToTop")} ↑</a>
        </div>
      </div>
    </div>
  </footer>;
}

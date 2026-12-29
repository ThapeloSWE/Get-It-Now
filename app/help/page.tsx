"use client";

import { useMemo, useState } from "react";
import { faqs, type FaqCategory } from "../../lib/help/faqs";
import type { TranslationKey } from "../../lib/i18n";
import { OFFICIAL_WHATSAPP_LINK } from "../../lib/constants";
import { useLocale } from "../../components/LocaleProvider";

const faqCategories: readonly FaqCategory[] = [
  "gettingStarted", "shopping", "delivery", "payments", "escrow",
  "services", "vendors", "drivers", "account", "privacy",
];

const categoryTranslationKeys: Record<FaqCategory, TranslationKey> = {
  gettingStarted: "help.categoryGettingStarted",
  shopping: "help.categoryShopping",
  delivery: "help.categoryDelivery",
  payments: "help.categoryPayments",
  escrow: "help.categoryEscrow",
  services: "help.categoryServices",
  vendors: "help.categoryVendors",
  drivers: "help.categoryDrivers",
  account: "help.categoryAccount",
  privacy: "help.categoryPrivacy",
};

export default function HelpPage() {
  const { t } = useLocale();
  const [search, setSearch] = useState("");
  const normalizedSearch = search.trim().toLocaleLowerCase();
  const filteredFaqs = useMemo(() => faqs.filter((faq) =>
    !normalizedSearch || `${faq.question} ${faq.answer}`.toLocaleLowerCase().includes(normalizedSearch),
  ), [normalizedSearch]);

  return <main className="portal-shell help-page">
    <header className="portal-header"><a href="/">Get It Now</a><span>{t("footer.support")}</span></header>
    <section className="portal-card help-intro">
      <p className="admin-eyebrow">{t("footer.faq")}</p>
      <h1>{t("help.title")}</h1>
      <p>{t("help.description")}</p>
      <label className="help-search">
        <span>{t("help.search")}</span>
        <input type="search" value={search} onChange={(event) => setSearch(event.target.value)}
          placeholder={t("help.searchPlaceholder")} />
      </label>
      <p className="help-result-count" role="status">{t("help.faqCount").replace("{count}", String(filteredFaqs.length))}</p>
    </section>
    <section className="help-faq-list" id="faq" aria-label={t("help.title")}>
      {faqCategories.map((category, index) => {
        const categoryFaqs = filteredFaqs.filter((faq) => faq.category === category);
        if (categoryFaqs.length === 0) return null;
        return <details className="help-faq-category" id={category === "privacy" ? "safety" : undefined}
          key={category} open={Boolean(normalizedSearch) || index === 0}>
          <summary><span>{t(categoryTranslationKeys[category])}</span><span>{categoryFaqs.length}</span></summary>
          <div className="help-faq-questions">
            {categoryFaqs.map((faq) => <details className="help-faq-item" key={faq.id}>
              <summary>{faq.question}</summary>
              <p>{faq.answer}</p>
            </details>)}
          </div>
        </details>;
      })}
      {filteredFaqs.length === 0 && <p className="portal-card" role="status">{t("help.noResults")}</p>}
    </section>
    <section className="portal-card help-contact" id="contact">
      <div>
        <p className="admin-eyebrow">{t("footer.contact")}</p>
        <h2>{t("help.getInTouch")}</h2>
        <p>{t("help.contactDescription")}</p>
      </div>
      <a className="portal-primary" href={OFFICIAL_WHATSAPP_LINK} target="_blank" rel="noreferrer"
        aria-label={t("help.getSupportLabel")}>{t("help.getSupport")}</a>
    </section>
  </main>;
}

"use client";

import "../../components/admin/admin.css";
import Link from "next/link";
import { useLocale } from "../../components/LocaleProvider";
import { ServiceDirectory } from "../../components/customer/ServiceDirectory";

export default function ServicesPage() {
  const { t } = useLocale();

  return (
    <main className="portal-shell services-page">
      <header className="portal-header"><Link href="/">Get It Now</Link><span>{t("services.eyebrow")}</span></header>
      <ServiceDirectory />
    </main>
  );
}

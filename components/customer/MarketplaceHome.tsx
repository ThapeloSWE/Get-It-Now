"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { CartProvider } from "../cart/CartProvider";
import { useCart } from "../cart/CartProvider";
import { VendorDiscovery } from "./VendorDiscovery";
import { CorridorPicker } from "./CorridorPicker";
import { BrandLogo } from "../BrandLogo";
import { serviceCategories } from "../../lib/services/catalog";
import { useTheme } from "../useTheme";
import { LocaleSwitcher, useLocale } from "../LocaleProvider";
import { AuthHeaderAction } from "../AuthHeaderAction";
import { useAuthStatus } from "../useAuthStatus";
import type { AuthStatus } from "../useAuthStatus";
import {
  MINIMUM_BASKET_MINOR,
  SMALL_BASKET_SERVICE_FEE_MINOR,
  STANDARD_SERVICE_FEE_MINOR,
} from "../../lib/constants.ts";

export function MarketplaceHome() {
  const { dark, toggleTheme } = useTheme();
  const { t } = useLocale();
  const authStatus = useAuthStatus();
  const towns = [
    { name:"Jane Furse", province:"Limpopo", latitude:-24.7603, longitude:29.8697 },
    { name:"Groblersdal", province:"Limpopo", latitude:-25.1680, longitude:29.3940 },
    { name:"Steelpoort", province:"Limpopo", latitude:-24.7330, longitude:30.1500 },
    { name:"Lebowakgomo", province:"Limpopo", latitude:-23.8330, longitude:29.7330 },
    { name:"Burgersfort", province:"Limpopo", latitude:-24.6680, longitude:30.3280 },
    { name:"Polokwane", province:"Limpopo", latitude:-23.9045, longitude:29.4689 },
    { name:"Makhado", province:"Limpopo", latitude:-23.0439, longitude:29.9040 },
    { name:"Waterval", province:"Limpopo", latitude:-23.0000, longitude:29.9000 },
    { name:"Pretoria", province:"Gauteng", latitude:-25.7479, longitude:28.2293 },
    { name:"Johannesburg", province:"Gauteng", latitude:-26.2041, longitude:28.0473 },
    { name:"Potchefstroom", province:"North West", latitude:-26.7145, longitude:27.0970 },
  ] as const;
  const [townName, setTownName] = useState("Jane Furse");
  const selectedTown = towns.find((item) => item.name === townName) ?? towns[0];
  const town = selectedTown.name;
  const province = selectedTown.province;
  const [search, setSearch] = useState("");
  const [deliveryArea, setDeliveryArea] = useState("");

  useEffect(() => {
    try {
      const saved = localStorage.getItem("get-it-town");
      if (saved) {
        const match = towns.find((item) => item.name === saved);
        if (match) setTownName(match.name);
      }
    } catch {}
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(async ({ coords }) => {
      try {
        const response = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${coords.latitude}&lon=${coords.longitude}`);
        if (!response.ok) return;
        const payload = await response.json() as { address?: { city?: string; town?: string; village?: string; state?: string } };
        const detected = payload.address?.city || payload.address?.town || payload.address?.village;
        if (!detected) return;
        const match = towns.find((item) => item.name.toLowerCase() === detected.toLowerCase());
        if (match) setTownName(match.name);
      } catch {}
    }, () => {}, { timeout: 5000, maximumAge: 300000 });
  }, []);

  function selectTown(value: string) {
    const match = towns.find((item) => item.name === value);
    if (!match) return;
    setTownName(match.name);
    setSearch("");
    try { localStorage.setItem("get-it-town", match.name); } catch {}
  }

  const categories = [
    { title: t("category.kotas"), icon: "K", image: "/category-kotas.jpg", href: "/categories/kotas", copy: t("home.categoryKotas") },
    { title: t("category.spaza"), icon: "G", image: "/category-groceries.jpg", href: "/categories/spaza", copy: t("home.categorySpaza") },
    { title: t("category.hardware"), icon: "H", image: "/category-hardware.jpg", href: "/categories/hardware", badge: t("home.hardwareBadge"), copy: t("home.categoryHardware") },
    { title: t("category.pharmacy"), icon: "P", image: "/category-pharmacy.jpg", href: "/categories/pharmacy", copy: t("home.categoryPharmacy") },
    { title: t("category.alcohol"), icon: "A", image: "/categories/alcohol.jpg", href: "/stores?category=alcohol", copy: t("home.categoryAlcohol") },
    { title: t("category.livestock"), icon: "L", image: "/categories/livestock.jpg", href: "/stores?category=livestock", copy: t("home.categoryLivestock") },
    { title: t("category.braaiMeat"), icon: "B", image: "/categories/braai_meat.jpg", href: "/stores?category=braai_meat", copy: t("home.categoryBraai") },
    { title: t("category.clothes"), icon: "C", image: "/categories/clothes.jpg", href: "/stores?category=clothes", copy: "Clothing, footwear and everyday fashion." },
  ];
  const serviceHighlights = [
    { id: "salon", image: "/services/barber.jpg" },
    { id: "carwash", image: "/services/car-wash.jpg" },
    { id: "health", image: "/services/clinic.jpg" },
    { id: "laundry", image: "/services/laundry.jpg" },
    { id: "tyre", image: "/services/tyre-repair.jpg" },
    { id: "catering", image: "/services/catering.jpg" },
    { id: "graphic", image: "/services/graphic-design.jpg" },
    { id: "lawyer", image: "/services/legal-services.jpg" },
  ] as const;

  return <CartProvider><div className="storefront" data-theme={dark ? "dark" : "light"}><main className="shell">
    <StorefrontHeader dark={dark} toggleTheme={toggleTheme} town={town}
      towns={towns} selectTown={selectTown} search={search} setSearch={setSearch} authStatus={authStatus} />
    <section className="storefront-hero">
      <div className="storefront-hero-copy">
        <p className="admin-eyebrow">{t("home.eyebrow")}</p>
        <h1>{t("home.headline")}</h1>
        <p>{t("home.delivered").replaceAll("{town}", town)}</p>
        <div className="storefront-hero-actions">
          <Link className="storefront-primary" href="/stores">{t("home.browse").replaceAll("{town}", town)}</Link>
          <Link className="storefront-secondary" href="/vendor">{t("home.register")}</Link>
        </div>
        <section className="storefront-offer" aria-label={t("home.buyerFee")}>
          <strong>{t("home.feeTitle")}</strong>
          <span>{t("home.feeDescription")
            .replaceAll("{standard}", (STANDARD_SERVICE_FEE_MINOR / 100).toFixed(2))
            .replaceAll("{minimum}", (MINIMUM_BASKET_MINOR / 100).toFixed(2))
            .replaceAll("{small}", (SMALL_BASKET_SERVICE_FEE_MINOR / 100).toFixed(2))}</span>
          <small>{t("home.cashless")}</small>
        </section>
        <div className="storefront-trust" aria-label={t("home.platformGuarantees")}>
          <span>{t("home.trustDelivery")}</span>
          <span>{t("home.trustTiers")}</span>
          <span>{t("home.trustPin")}</span>
        </div>
      </div>
      <div className="storefront-hero-media">
        <img src="/local-corridor-photo.jpg"
          alt={t("home.heroImageAlt")} loading="eager" />
        <span>{t("home.localStores").replaceAll("{town}", town)}</span>
      </div>
    </section>
    <CorridorPicker town={selectedTown} towns={towns} onSelect={setDeliveryArea} onTownChange={selectTown} />
    {deliveryArea && <p className="selected-delivery-area">Showing stores matching delivery area: <strong>{deliveryArea}</strong></p>}
    <section className="storefront-categories" aria-label={t("home.categoriesLabel")}>
      {categories.map((category) => <Link href={category.href} className="category-card" key={category.title}>
        <img className="category-image" src={category.image} alt="" loading="lazy" />
        <div className="category-copy">
          <strong>{category.title}</strong>
          <span>{category.copy}</span>
          {category.badge && <span className="category-badge">{category.badge}</span>}
        </div>
      </Link>)}
    </section>
    <section className="home-services" aria-labelledby="home-services-title">
      <header className="home-services-heading">
        <div>
          <p className="admin-eyebrow">{t("home.servicesEyebrow")}</p>
          <h2 id="home-services-title">{t("home.servicesTitle")}</h2>
          <p>{t("home.servicesDescription")}</p>
        </div>
        <Link className="storefront-secondary" href="/services">{t("home.servicesBrowse")} <span aria-hidden="true">→</span></Link>
      </header>
      <div className="home-services-grid">
        {serviceHighlights.map((service) => {
          const category = serviceCategories.find((item) => item.id === service.id);
          if (!category) return null;
          return <Link className="home-service-card" href={`/services?category=${service.id}`} key={service.id}>
            <img src={service.image} alt="" loading="lazy" />
            <span>{t(category.labelKey)}</span>
            <span className="home-service-arrow" aria-hidden="true">↗</span>
          </Link>;
        })}
      </div>
    </section>
    <VendorDiscovery town={town} province={province} search={search} area={deliveryArea}
      latitude={selectedTown.latitude} longitude={selectedTown.longitude} />
    <MobileBottomNav />
  </main></div></CartProvider>;
}

function MobileBottomNav() {
  const { t } = useLocale();
  return <nav className="mobile-bottom-nav" aria-label="Mobile navigation">
    <Link href="/stores" aria-label={t("nav.stores")}><span aria-hidden="true">▦</span><strong>{t("nav.stores")}</strong></Link>
    <Link href="/services" aria-label={t("nav.services")}><span aria-hidden="true">✦</span><strong>{t("nav.services")}</strong></Link>
    <Link href="/stores?deals=1" aria-label={t("nav.deals")}><span aria-hidden="true">◇</span><strong>{t("nav.deals")}</strong></Link>
    <Link href="/account" aria-label={t("nav.orders")}><span aria-hidden="true">▤</span><strong>{t("nav.orders")}</strong></Link>
    <Link href="/account" aria-label={t("nav.account")}><span aria-hidden="true">○</span><strong>{t("nav.account")}</strong></Link>
  </nav>;
}

function StorefrontHeader({
  dark,
  toggleTheme,
  town,
  towns,
  selectTown,
  search,
  setSearch,
  authStatus,
}: {
  dark: boolean;
  toggleTheme: () => void;
  town: string;
  towns: readonly { name: string; province: string; latitude: number; longitude: number }[];
  selectTown: (value: string) => void;
  search: string;
  setSearch: (value: string) => void;
  authStatus: AuthStatus;
}) {
  const { items } = useCart();
  const { t } = useLocale();
  const count = items.reduce((total, item) => total + item.quantity, 0);
  return <header className="storefront-header">
    <div className="storefront-header-main">
      <button type="button" className="storefront-menu" aria-label="Open navigation"
        data-global-menu-trigger aria-expanded="false" aria-controls="global-page-sidebar"
        onClick={(event) => window.dispatchEvent(new CustomEvent("getit:open-menu", { detail: event.currentTarget }))}>
        <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d="M4 6h16M4 12h16M4 18h16" />
        </svg>
      </button>
      <Link className="storefront-brand" href="/" aria-label="Get It Now home"><BrandLogo theme={dark ? "dark" : "light"} /></Link>
      <label className="town-toggle">
        <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z" /><circle cx="12" cy="10" r="2.5" />
        </svg>
        <select aria-label={t("nav.chooseTown")} value={town} onChange={(event) => selectTown(event.target.value)}>
          {towns.map((item) => <option value={item.name} key={item.name}>{item.name}, {item.province}</option>)}
        </select>
      </label>
      <nav className="storefront-nav">
        <Link href="/stores">{t("nav.stores")}</Link>
        <Link href="/services">{t("nav.services")}</Link>
        <Link href="/stores?deals=1">{t("nav.deals")}</Link>
        <Link href="/account">{t("nav.orders")}</Link>
        <AuthHeaderAction className="storefront-auth-action" status={authStatus} />
        <LocaleSwitcher className="language-toggle" />
        <button type="button" className="theme-toggle" onClick={toggleTheme} aria-pressed={dark} aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}>
          {dark ? <span aria-hidden="true">☀</span> : <span aria-hidden="true">☾</span>}
        </button>
        <Link className="storefront-cart" href="/cart">{t("nav.cart")} ({count})</Link>
      </nav>
    </div>
    <label className="storefront-search">
      <span className="sr-only">{t("home.searchLabel")}</span>
      <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("nav.search")} />
    </label>
  </header>;
}

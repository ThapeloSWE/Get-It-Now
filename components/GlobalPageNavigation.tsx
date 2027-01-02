"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { OFFICIAL_WHATSAPP_LINK, OFFICIAL_WHATSAPP_NUMBER } from "../lib/constants";
import { parseStoredCart } from "./cart/cart-storage";
import { BrandLogo } from "./BrandLogo";
import { LocaleSwitcher, useLocale } from "./LocaleProvider";
import { useTheme } from "./useTheme";
import { AuthHeaderAction } from "./AuthHeaderAction";
import { useAuthStatus } from "./useAuthStatus";

interface SidebarCategory {
  id: string;
  slug: string;
  name: string;
  is_department: boolean;
  parent_id: string | null;
}

const expandableGroups = [
  {
    id: "stores",
    label: "Stores",
    icon: "▦",
    links: [
      { href: "/stores", label: "All Stores" },
      { href: "/categories/kotas", label: "Kotas & Takeaways" },
      { href: "/categories/spaza", label: "Spaza & Groceries" },
      { href: "/categories/hardware", label: "Hardware & Building" },
      { href: "/categories/pharmacy", label: "Pharmacy & Essentials" },
      { href: "/stores?sort=popular", label: "Popular Stores" },
      { href: "/stores?sort=nearby", label: "Nearby Stores" },
    ],
  },
  {
    id: "deals",
    label: "Deals",
    icon: "◇",
    links: [
      { href: "/stores?deals=1", label: "All Deals" },
      { href: "/stores?deals=1&sort=special", label: "Special Offers" },
      { href: "/stores?deals=1&sort=featured", label: "Featured Promotions" },
    ],
  },
  {
    id: "orders",
    label: "Orders",
    icon: "▤",
    links: [
      { href: "/account?section=orders", label: "My Orders" },
      { href: "/account?section=orders", label: "Track Orders" },
    ],
  },
  {
    id: "account",
    label: "Account",
    icon: "○",
    links: [
      { href: "/account?section=profile", label: "My Profile" },
      { href: "/account?section=addresses", label: "Addresses" },
      { href: "/account?section=wallet", label: "Wallet" },
      { href: "/account?section=favorites", label: "Favourites" },
      { href: "/account?section=security", label: "Security & Privacy" },
      { href: "/account?section=preferences", label: "Preferences" },
    ],
  },
  {
    id: "services",
    label: "Services",
    icon: "✦",
    links: [
      { href: "/services", label: "Available Services" },
      { href: "/account?section=bookings", label: "My Bookings" },
    ],
  },
] as const;

const directLinks = [
  { href: "/", label: "Home", icon: "⌂" },
] as const;

function isActivePath(pathname: string, href: string): boolean {
  const path = href.split("?")[0];
  return path === "/" ? pathname === "/" : pathname === path || pathname.startsWith(`${path}/`);
}

export function GlobalPageNavigation() {
  const pathname = usePathname();
  const router = useRouter();
  const { t, locale, setLocale } = useLocale();
  const { dark, toggleTheme } = useTheme();
  const authStatus = useAuthStatus();
  const [menuOpen, setMenuOpen] = useState(false);
  const [expandedGroup, setExpandedGroup] = useState<string | null>(null);
  const [cartCount, setCartCount] = useState(0);
  const [search, setSearch] = useState("");
  const [town, setTown] = useState("Jane Furse");
  const [marketplaceCategories, setMarketplaceCategories] = useState<SidebarCategory[]>([]);
  const towns = [
    { name:"Jane Furse", province:"Limpopo", latitude:-24.7603, longitude:29.8697 },
    { name:"Groblersdal", province:"Limpopo", latitude:-25.168, longitude:29.394 },
    { name:"Steelpoort", province:"Limpopo", latitude:-24.733, longitude:30.15 },
    { name:"Lebowakgomo", province:"Limpopo", latitude:-23.833, longitude:29.733 },
    { name:"Burgersfort", province:"Limpopo", latitude:-24.668, longitude:30.328 },
    { name:"Polokwane", province:"Limpopo", latitude:-23.9045, longitude:29.4689 },
    { name:"Makhado", province:"Limpopo", latitude:-23.0439, longitude:29.904 },
    { name:"Waterval", province:"Limpopo", latitude:-23.0000, longitude:29.900 },
    { name:"Pretoria", province:"Gauteng", latitude:-25.7479, longitude:28.2293 },
    { name:"Johannesburg", province:"Gauteng", latitude:-26.2041, longitude:28.0473 },
    { name:"Potchefstroom", province:"North West", latitude:-26.7145, longitude:27.097 },
  ] as const;
  const visitedPaths = useRef<string[]>([]);
  const sidebarRef = useRef<HTMLElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const previousPath = visitedPaths.current[visitedPaths.current.length - 1];
    if (previousPath !== pathname) visitedPaths.current.push(pathname);
    setMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    const openDrawer = (event: Event) => {
      returnFocusRef.current = event instanceof CustomEvent && event.detail instanceof HTMLElement
        ? event.detail
        : event.target instanceof HTMLElement ? event.target : null;
      setMenuOpen(true);
    };
    window.addEventListener("getit:open-menu", openDrawer);
    return () => window.removeEventListener("getit:open-menu", openDrawer);
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusableSelector = "a[href], button:not(:disabled), select:not(:disabled), input:not(:disabled), [tabindex='0']";
    window.requestAnimationFrame(() => sidebarRef.current?.querySelector<HTMLElement>("button")?.focus());
    function handleDrawerKeydown(event: KeyboardEvent) {
      if (event.key === "Escape") setMenuOpen(false);
      if (event.key !== "Tab") return;
      const focusable = Array.from(sidebarRef.current?.querySelectorAll<HTMLElement>(focusableSelector) ?? []);
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    window.addEventListener("keydown", handleDrawerKeydown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleDrawerKeydown);
      if (returnFocusRef.current?.isConnected) returnFocusRef.current.focus();
    };
  }, [menuOpen]);

  useEffect(() => {
    function refreshCartCount() {
      try {
        const saved = window.localStorage.getItem("get-it-cart");
        const items = saved === null ? [] : parseStoredCart(saved);
        setCartCount(items?.reduce((total, item) => total + item.quantity, 0) ?? 0);
      } catch {
        setCartCount(0);
      }
    }
    refreshCartCount();
    window.addEventListener("storage", refreshCartCount);
    window.addEventListener("getit:cart-changed", refreshCartCount);
    return () => {
      window.removeEventListener("storage", refreshCartCount);
      window.removeEventListener("getit:cart-changed", refreshCartCount);
    };
  }, []);

  useEffect(() => {
    try {
      const savedTown = window.localStorage.getItem("get-it-town");
      if (savedTown && towns.some((item) => item.name === savedTown)) setTown(savedTown);
    } catch {}
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/taxonomy/categories", { cache: "no-store", signal: controller.signal })
      .then(async (response) => response.ok ? response.json() : [])
      .then((payload: unknown) => {
        if (!Array.isArray(payload)) return;
        setMarketplaceCategories(payload.filter((item): item is SidebarCategory =>
          typeof item === "object" && item !== null
          && "id" in item && typeof item.id === "string"
          && "slug" in item && typeof item.slug === "string"
          && "name" in item && typeof item.name === "string"
          && "is_department" in item && typeof item.is_department === "boolean"
          && "parent_id" in item && (typeof item.parent_id === "string" || item.parent_id === null),
        ));
      })
      .catch(() => setMarketplaceCategories([]));
    return () => controller.abort();
  }, []);

  function selectTown(value: string) {
    const selected = towns.find((item) => item.name === value);
    if (!selected) return;
    setTown(value);
    try { window.localStorage.setItem("get-it-town", value); } catch {}
    window.dispatchEvent(new CustomEvent("getit:town-change", { detail: selected }));
  }

  function submitSearch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = search.trim();
    router.push(query ? `/stores?q=${encodeURIComponent(query)}` : "/stores");
  }

  function goBack() {
    const paths = visitedPaths.current;
    const previousPath = paths.length > 1 ? paths[paths.length - 2] : undefined;
    if (previousPath) {
      paths.pop();
      router.push(previousPath);
      return;
    }
    router.push("/");
  }

  function toggleDrawer(event: React.MouseEvent<HTMLButtonElement>) {
    returnFocusRef.current = event.currentTarget;
    setMenuOpen((open) => !open);
  }

  return (
    <>
      {pathname !== "/" && <header className="global-page-navigation" data-theme={dark ? "dark" : "light"}>
        <div className="global-page-header-main">
          <button className="global-page-menu" type="button" aria-label={menuOpen ? "Close navigation" : "Open navigation"} aria-expanded={menuOpen}
            aria-controls="global-page-sidebar" onClick={toggleDrawer}>
            <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              {menuOpen ? <path d="m6 6 12 12M18 6 6 18" /> : <path d="M4 6h16M4 12h16M4 18h16" />}
            </svg>
          </button>
          <button className="global-page-back" type="button" aria-label="Go back" onClick={goBack}>
            <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="m15 18-6-6 6-6M9 12h11" />
            </svg>
          </button>
          <Link className="global-page-brand" href="/" aria-label="Get It Now home"><BrandLogo theme={dark ? "dark" : "light"} /></Link>
          <label className="global-page-town">
            <svg aria-hidden="true" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z" /><circle cx="12" cy="10" r="2.5" />
            </svg>
            <select aria-label="Choose town" value={town} onChange={(event) => selectTown(event.target.value)}>
              {towns.map(({name,province}) => <option value={name} key={name}>{name}, {province}</option>)}
            </select>
          </label>
          <nav className="global-page-header-nav" aria-label="Marketplace navigation">
            <Link href="/stores">{t("nav.stores")}</Link>
            <Link href="/stores?deals=1">{t("nav.deals")}</Link>
            <Link href="/account">{t("nav.orders")}</Link>
            <AuthHeaderAction className="global-page-auth-action" status={authStatus} />
            <LocaleSwitcher className="global-page-locale" />
            <button className="global-page-theme" type="button" onClick={toggleTheme} aria-pressed={dark}
              aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}>
              <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                {dark ? <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4" /></> : <path d="M20.5 15.3A9 9 0 0 1 8.7 3.5 9 9 0 1 0 20.5 15.3Z" />}
              </svg>
            </button>
            <Link className="global-page-cart" href="/cart">{t("nav.cart")} ({cartCount})</Link>
          </nav>
        </div>
        <form className="global-page-search" role="search" onSubmit={submitSearch}>
          <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" />
          </svg>
          <label className="sr-only" htmlFor="global-marketplace-search">Search stores and products</label>
          <input id="global-marketplace-search" type="search" value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t("nav.search")} />
        </form>
      </header>}
      <button className={`global-page-backdrop${menuOpen ? " is-open" : ""}`} type="button"
        aria-label="Close navigation" tabIndex={menuOpen ? 0 : -1}
        onClick={() => setMenuOpen(false)} />
      <aside id="global-page-sidebar" role="dialog" aria-modal={menuOpen}
        className={`global-page-sidebar${menuOpen ? " is-open" : ""}`} data-theme={dark ? "dark" : "light"}
        aria-label="Site navigation" aria-hidden={!menuOpen} inert={!menuOpen} ref={sidebarRef}>
        <div className="global-page-sidebar-heading">
          <div className="global-page-brand"><BrandLogo theme={dark ? "dark" : "light"} /><small>{town}, {towns.find((item)=>item.name===town)?.province ?? "South Africa"}</small></div>
          <button type="button" aria-label="Close navigation" onClick={() => setMenuOpen(false)}>
            <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="m6 6 12 12M18 6 6 18" />
            </svg>
          </button>
        </div>
        <button className="global-page-drawer-theme" type="button" onClick={toggleTheme} aria-pressed={dark}>
          <span aria-hidden="true">{dark ? "☀" : "☾"}</span>
          {dark ? "Switch to light mode" : "Switch to dark mode"}
        </button>
        <nav className="global-page-links" aria-label="Main navigation">
          {directLinks.map(({ href, label, icon }) =>
            <Link href={href} key={href} aria-current={isActivePath(pathname, href) ? "page" : undefined}
              onClick={() => setMenuOpen(false)}><span className="global-page-icon" aria-hidden="true">{icon}</span>{label}<span className="global-page-chevron" aria-hidden="true">›</span></Link>)}
          {expandableGroups.map((group) => {
            const expanded = expandedGroup === group.id
              && (group.id !== "account" || authStatus === "signed-in");
            return <section className="global-page-group" key={group.id}>
              <button type="button" className="global-page-group-toggle" aria-expanded={expanded}
                onClick={() => {
                  if (group.id === "account" && authStatus !== "signed-in") {
                    setMenuOpen(false);
                    router.push("/login?next=%2Faccount");
                    return;
                  }
                  setExpandedGroup(expanded ? null : group.id);
                }}>
                <span className="global-page-icon" aria-hidden="true">{group.icon}</span><span>{group.label}</span>
                <span className={`global-page-chevron${expanded ? " is-expanded" : ""}`} aria-hidden="true">⌄</span>
              </button>
              <div className={`global-page-submenu${expanded ? " is-expanded" : ""}`} aria-hidden={!expanded}>
                {group.id === "account" && authStatus !== "signed-in"
                  ? <Link href="/login?next=%2Faccount" tabIndex={expanded ? 0 : -1}
                    onClick={() => setMenuOpen(false)}><span className="global-page-submenu-dot" aria-hidden="true" />Login to access your account</Link>
                  : group.id === "stores"
                    ? <>
                     <Link href="/stores" tabIndex={expanded ? 0 : -1} onClick={() => setMenuOpen(false)}><span className="global-page-submenu-dot" aria-hidden="true" />All Stores</Link>
                     {marketplaceCategories.filter((category) => !category.is_department).map((category) => <span key={category.id}>
                       <Link href={`/categories/${category.slug}`} tabIndex={expanded ? 0 : -1}
                         onClick={() => setMenuOpen(false)}><span className="global-page-submenu-dot" aria-hidden="true" />{category.name}</Link>
                       {marketplaceCategories.filter((department) => department.parent_id === category.id).map((department) =>
                         <Link className="global-page-submenu-department" href={`/categories/${category.slug}?department=${department.slug}`}
                           key={department.id} tabIndex={expanded ? 0 : -1} onClick={() => setMenuOpen(false)}>
                           <span className="global-page-submenu-dot" aria-hidden="true" />{department.name}
                         </Link>)}
                     </span>)}
                     <Link href="/stores?sort=popular" tabIndex={expanded ? 0 : -1} onClick={() => setMenuOpen(false)}><span className="global-page-submenu-dot" aria-hidden="true" />Popular Stores</Link>
                     <Link href="/stores?sort=nearby" tabIndex={expanded ? 0 : -1} onClick={() => setMenuOpen(false)}><span className="global-page-submenu-dot" aria-hidden="true" />Nearby Stores</Link>
                    </>
                    : group.id === "services"
                     ? <>
                       <Link href="/services" tabIndex={expanded ? 0 : -1} onClick={() => setMenuOpen(false)}><span className="global-page-submenu-dot" aria-hidden="true" />Available Services</Link>
                       <Link href="/services?category=graphic" tabIndex={expanded ? 0 : -1} onClick={() => setMenuOpen(false)}><span className="global-page-submenu-dot" aria-hidden="true" />Graphic Designers</Link>
                       <Link href="/services?category=catering" tabIndex={expanded ? 0 : -1} onClick={() => setMenuOpen(false)}><span className="global-page-submenu-dot" aria-hidden="true" />Catering</Link>
                       <Link href="/services?category=lawyer" tabIndex={expanded ? 0 : -1} onClick={() => setMenuOpen(false)}><span className="global-page-submenu-dot" aria-hidden="true" />Legal Services</Link>
                       <Link href="/account?section=bookings" tabIndex={expanded ? 0 : -1} onClick={() => setMenuOpen(false)}><span className="global-page-submenu-dot" aria-hidden="true" />My Bookings</Link>
                     </>
                     : group.links.map(({ href, label }) => <Link href={href} key={`${href}:${label}`}
                       aria-current={isActivePath(pathname, href) ? "page" : undefined} tabIndex={expanded ? 0 : -1}
                       onClick={() => setMenuOpen(false)}><span className="global-page-submenu-dot" aria-hidden="true" />{label}</Link>)}
              </div>
            </section>;
          })}
          {authStatus !== "signed-in" && authStatus !== "loading" && <Link className="global-page-login-link" href="/login?next=%2Faccount"
            onClick={() => setMenuOpen(false)}><span className="global-page-icon" aria-hidden="true">↪</span>Login</Link>}
          <section className="global-page-group">
            <button type="button" className="global-page-group-toggle" aria-expanded={expandedGroup === "language"}
              onClick={() => setExpandedGroup(expandedGroup === "language" ? null : "language")}>
              <span className="global-page-icon" aria-hidden="true">◎</span><span>Language</span>
              <span className={`global-page-chevron${expandedGroup === "language" ? " is-expanded" : ""}`} aria-hidden="true">⌄</span>
            </button>
            <div className={`global-page-submenu${expandedGroup === "language" ? " is-expanded" : ""}`}
              aria-hidden={expandedGroup !== "language"}>
              <button type="button" className="global-page-language-choice" aria-pressed={locale === "en"}
                tabIndex={expandedGroup === "language" ? 0 : -1} onClick={() => setLocale("en")}>English</button>
              <button type="button" className="global-page-language-choice" aria-pressed={locale === "se"}
                tabIndex={expandedGroup === "language" ? 0 : -1} onClick={() => setLocale("se")}>Sepedi</button>
              <button type="button" className="global-page-language-choice" aria-pressed={locale === "zu"}
                tabIndex={expandedGroup === "language" ? 0 : -1} onClick={() => setLocale("zu")}>isiZulu</button>
              <button type="button" className="global-page-language-choice" aria-pressed={locale === "xh"}
                tabIndex={expandedGroup === "language" ? 0 : -1} onClick={() => setLocale("xh")}>isiXhosa</button>
              <button type="button" className="global-page-language-choice" aria-pressed={locale === "af"}
                tabIndex={expandedGroup === "language" ? 0 : -1} onClick={() => setLocale("af")}>Afrikaans</button>
            </div>
          </section>
          <Link className="global-page-cart-link" href="/cart" aria-current={isActivePath(pathname, "/cart") ? "page" : undefined}
            onClick={() => setMenuOpen(false)}><span className="global-page-icon" aria-hidden="true">▣</span>{t("nav.cart")} ({cartCount})</Link>
          <Link className="global-page-help-link" href="/help#faq" onClick={() => setMenuOpen(false)}>Help Centre</Link>
          <Link className="global-page-help-link" href="/help#contact" onClick={() => setMenuOpen(false)}>Contact Support</Link>
        </nav>
        <div className="global-page-sidebar-promo">
          <strong>Fast local delivery</strong><span>Across {town} and nearby areas.</span>
        </div>
        <a className="global-page-support" href={OFFICIAL_WHATSAPP_LINK} target="_blank" rel="noreferrer">
          <strong>Need help?</strong><span>WhatsApp support · {OFFICIAL_WHATSAPP_NUMBER}</span>
        </a>
        <div className="global-page-local-banner">Shop local.<br />Support local.</div>
      </aside>
    </>
  );
}

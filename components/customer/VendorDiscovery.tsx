"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useCart } from "../cart/CartProvider";
import { getSafeImageSource, ProductImage } from "./ProductImage";
import { calculateShelfPriceMinor } from "../../lib/pricing.ts";
import { useLocale } from "../LocaleProvider";
import { categoryMatchesFilter, getStoreCategory } from "../../lib/store-categories";

interface Product {
  id: string;
  name: string;
  price_minor: number;
  image_url: string | null;
  category: string;
  quantity_sold?: number;
  item_type?: "product" | "service";
  requires_buyer_collection?: boolean;
  collection_type?: "empties" | "crates" | "gas_cylinder" | "none";
  preparation_state?: "raw_butchery" | "hot_shisanyama" | null;
  livestock_class?: "poultry" | "smallstock" | "cattle" | null;
  item_weight_kg?: number | null;
  is_fuel_bundle?: boolean;
}

interface Vendor {
  id: string;
  display_name: string;
  distance_m: number;
  district: string | null;
  banner_url: string | null;
  logo_url: string | null;
  operational_status: "open" | "paused" | "closed";
  vendor_type: "retail" | "service" | "hybrid";
  payout_schedule: "weekly" | "48h";
  catalog_items: Array<{
    id: string;
    name: string;
    description: string | null;
    price_minor: number;
    is_available: boolean;
    image_url: string | null;
    category: string;
    item_type: "product" | "service";
    requires_buyer_collection?: boolean;
    collection_type?: "empties" | "crates" | "gas_cylinder" | "none";
    preparation_state?: "raw_butchery" | "hot_shisanyama" | null;
    livestock_class?: "poultry" | "smallstock" | "cattle" | null;
    item_weight_kg?: number | null;
    is_fuel_bundle?: boolean;
  }>;
  top_products: Product[];
}

interface VendorsPayload { vendors: Vendor[]; }

export function VendorDiscovery({ town = "Jane Furse", province = "Limpopo", search = "", area = "", latitude = -24.7603, longitude = 29.8697 }: {
  town?: string;
  province?: string;
  search?: string;
  area?: string;
  latitude?: number;
  longitude?: number;
}) {
  const [location, setLocation] = useState({ town, province, latitude, longitude });
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [shareMessage, setShareMessage] = useState("");
  const [stale, setStale] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState("");
  const [sortMode, setSortMode] = useState("nearby");
  const [dealsOnly, setDealsOnly] = useState(false);
  const { addItem, items } = useCart();
  const { t } = useLocale();
  const selectedDistrict = `${location.province} — ${location.town}`;
  const encodedLocation = selectedDistrict ? encodeURIComponent(selectedDistrict) : "";
  const inviteUrl = `https://getitnow.org.za/vendor/onboarding${encodedLocation ? `?district=${encodedLocation}` : ""}`;

  useEffect(() => {
    setLocation({ town, province, latitude, longitude });
  }, [town, province, latitude, longitude]);

  useEffect(() => {
    const knownTowns = [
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
    try {
      const savedTown = window.localStorage.getItem("get-it-town");
      const selectedTown = knownTowns.find((item) => item.name === savedTown);
      if (selectedTown) {
        setLocation({
          town: selectedTown.name,
          province: selectedTown.province,
          latitude: selectedTown.latitude,
          longitude: selectedTown.longitude,
        });
      }
    } catch {}
    function handleTownChange(event: Event) {
      if (!(event instanceof CustomEvent) || typeof event.detail !== "object" || event.detail === null) return;
      const detail = event.detail as { name?: unknown; province?: unknown; latitude?: unknown; longitude?: unknown };
      if (typeof detail.name !== "string" || typeof detail.province !== "string"
        || typeof detail.latitude !== "number" || typeof detail.longitude !== "number") return;
      setLocation({ town: detail.name, province: detail.province, latitude: detail.latitude, longitude: detail.longitude });
    }
    window.addEventListener("getit:town-change", handleTownChange);
    return () => window.removeEventListener("getit:town-change", handleTownChange);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setCategoryFilter(params.get("category")?.trim().toLowerCase() ?? "");
    setSortMode(params.get("sort") ?? "nearby");
    setDealsOnly(params.get("deals") === "1");
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setMessage("");
    const load = async (latitude: number, longitude: number) => {
      try {
        const query = `lat=${latitude}&lng=${longitude}`;
        const response = await fetch(`/api/vendors?${query}`);
        const payload = await response.json() as VendorsPayload & { error?: string };
        if (!response.ok) throw new Error(payload.error === "discovery_unavailable" ? "Stores are temporarily unavailable. Please try again shortly." : "Could not load local stores.");
        if (active) {
          setVendors(payload.vendors);
          setStale(response.headers.get("x-get-it-cache") === "stale");
        }
      } catch (error) {
        if (active) setMessage(error instanceof Error ? error.message : "Could not load local stores.");
      } finally {
        if (active) setLoading(false);
      }
    };
    void load(location.latitude, location.longitude);
    return () => { active = false; };
  }, [location.latitude, location.longitude]);

  function addProduct(vendor: Vendor, product: Product) {
    const catalogProduct = vendor.catalog_items.find((item) => item.id === product.id);
    const basePriceMinor = product.price_minor;
    const priceMinor = product.item_type === "service"
      ? basePriceMinor
      : calculateShelfPriceMinor(basePriceMinor, vendor.payout_schedule === "48h" ? "48h" : "weekly");
    addItem({
      catalogItemId: product.id,
      vendorId: vendor.id,
      vendorName: vendor.display_name,
      name: product.name,
      priceMinor,
      basePriceMinor,
      imageUrl: product.image_url,
      category: product.category,
      requiresBuyerCollection: product.requires_buyer_collection ?? catalogProduct?.requires_buyer_collection ?? false,
      collectionType: product.collection_type ?? catalogProduct?.collection_type ?? "none",
      preparationState: product.preparation_state ?? catalogProduct?.preparation_state ?? null,
    });
  }

  async function shareInvite() {
    const text = `Invite a local business to join Get It Now in ${location.town}: ${inviteUrl}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: `Get It Now in ${location.town}`, text, url: inviteUrl });
        return;
      } catch (reason) {
        if (reason instanceof Error && reason.name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setShareMessage("Vendor invite link copied.");
    } catch {
      setShareMessage(`Copy or share this link: ${inviteUrl}`);
    }
  }

  const visibleVendors = vendors.filter((vendor) => {
    if (dealsOnly) return false;
    const categoryMatches = !categoryFilter || vendor.catalog_items.some((item) =>
      categoryMatchesFilter(item.category, categoryFilter),
    );
    if (!categoryMatches) return false;
    if (area && !vendor.district?.toLocaleLowerCase().includes(area.toLocaleLowerCase())) return false;
    return search.trim()
      ? (() => {
        const needle = search.trim().toLowerCase();
        return vendor.display_name.toLowerCase().includes(needle)
          || vendor.catalog_items.some((item) => item.name.toLowerCase().includes(needle) || item.category.toLowerCase().includes(needle));
      })()
      : true;
  }).sort((left, right) => {
    if (sortMode === "popular") {
      const sales = (vendor: Vendor) => vendor.top_products.reduce((total, item) => total + (item.quantity_sold ?? 0), 0);
      return sales(right) - sales(left);
    }
    return left.distance_m - right.distance_m;
  });
  const activeCategoryCover = getStoreCategory(categoryFilter);

  return <section className="vendor-discovery">
    {activeCategoryCover && <header className="vendor-category-cover"
      style={{ backgroundImage: `linear-gradient(90deg, rgba(9,9,11,.88), rgba(9,9,11,.24)), url("${activeCategoryCover.image}")` }}>
      <p className="admin-eyebrow">{t("home.localStoresEyebrow")}</p>
      <h1>{t(activeCategoryCover.key)}</h1>
      <p>{activeCategoryCover.description} {t("home.localStores").replaceAll("{town}", location.town)}</p>
    </header>}
    <div className="featured-store-heading"><p className="admin-eyebrow">{t("home.featured")}</p><h2>{t("home.storesHeading").replaceAll("{town}", location.town)}</h2></div>
    {loading && <div className="vendor-store-grid" aria-label="Loading local stores">{[1, 2, 3].map((id) => <div className="card skeleton" key={id} style={{ height: 280 }} />)}</div>}
    {!loading && message && <div className="card vendor-empty-state" role="alert">{message}</div>}
    {!loading && !message && visibleVendors.length === 0 && (
      <article className="card vendor-empty-state">
        <p className="admin-eyebrow">{t("home.localStoresEyebrow")}</p>
        <h2>{dealsOnly
          ? "Public deal listings are not currently available."
          : area ? `No stores currently list delivery to ${area}.`
            : t("home.noStores").replaceAll("{town}", location.town)}</h2>
        <p>{dealsOnly || area ? "Browse all local stores to see currently available listings." : t("home.inviteCopy")}</p>
        {dealsOnly || area
          ? <Link className="marketplace-register-link" href="/stores">Browse all stores</Link>
          : <VendorInviteCard town={location.town} inviteUrl={inviteUrl} onShare={() => void shareInvite()} />}
        {shareMessage && <p role="status">{shareMessage}</p>}
      </article>
    )}
    {!loading && !message && visibleVendors.length > 0 && <div className="vendor-store-grid">
      {stale && <p role="status" className="vendor-stale-notice">Showing saved vendor listings. Prices and availability may have changed; reconnect to refresh.</p>}
      {visibleVendors.map((vendor) => {
        const products = vendor.top_products.length
          ? vendor.top_products
          : vendor.catalog_items.filter((product) => product.is_available).slice(0, 3);
        const bannerUrl = getSafeImageSource(vendor.banner_url);
        const logoUrl = getSafeImageSource(vendor.logo_url);
        return <article className="vendor-store-card" key={vendor.id}>
          <Link className="vendor-card-banner" href={`/stores/${vendor.id}`} style={bannerUrl ? { backgroundImage: `linear-gradient(90deg, rgba(9,9,11,.82), rgba(9,9,11,.16)), url("${bannerUrl}")` } : undefined}>
            {logoUrl && <img className="vendor-store-logo" src={logoUrl} alt="" loading="lazy" />}
            <div><h2>{vendor.display_name}</h2><span>{vendor.district ?? (selectedDistrict || "Jane Furse · Sekhukhune")}</span></div>
            <span className="vendor-distance">{(vendor.distance_m / 1000).toFixed(1)} km</span>
          </Link>
          <div className="vendor-top-products">
            <h3>{t("home.popular")}</h3>
            {products.length === 0 ? <p className="vendor-muted">{t("home.newItems")}</p> : products.map((product) => {
              const quantity = items.find((line) => line.catalogItemId === product.id)?.quantity ?? 0;
              return <article className="vendor-top-product" key={product.id}>
                <ProductImage imageUrl={product.image_url} name={product.name} category={product.category} />
                <div className="vendor-product-copy">
                  <Link href={`/products/${product.id}`}>{product.name}</Link>
                  <span>R {(calculateShelfPriceMinor(product.price_minor, vendor.payout_schedule === "48h" ? "48h" : "weekly") / 100).toFixed(2)}</span>
                </div>
                <button type="button" aria-label={`Add ${product.name} to cart`} disabled={vendor.operational_status !== "open" || quantity >= 99 || (items.length >= 50 && quantity === 0)} onClick={() => addProduct(vendor, product)}>+</button>
              </article>;
            })}
          </div>
          <Link className="vendor-store-open" href={`/stores/${vendor.id}`}>{vendor.operational_status === "open" ? t("home.storeBrowse") : t("home.closedStatus").replaceAll("{status}", vendor.operational_status)} <span aria-hidden="true">→</span></Link>
        </article>;
      })}
    </div>}
    {!loading && !message && visibleVendors.length > 0 && <>
      <VendorInviteCard town={location.town} inviteUrl={inviteUrl} onShare={() => void shareInvite()} />
      {shareMessage && <p role="status" className="vendor-invite-message">{shareMessage}</p>}
    </>}
  </section>;
}

function VendorInviteCard({ town, inviteUrl, onShare }: { town: string; inviteUrl: string; onShare: () => void }) {
  const { t } = useLocale();
  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(`Invite local vendors in ${town} to join Get It Now: ${inviteUrl}`)}`;
  return <aside className="vendor-invite-card">
    <div><p className="admin-eyebrow">{t("home.growMarketplace")}</p><h2>{t("home.invite").replaceAll("{town}", town)}</h2>
      <p>{t("home.inviteCopy")}</p></div>
    <div className="vendor-invite-actions">
      <a className="marketplace-primary-link" href={whatsappUrl} target="_blank" rel="noreferrer">{t("home.inviteWhatsApp")}</a>
      <button type="button" onClick={onShare}>{t("home.shareInvite")}</button>
      <Link className="marketplace-register-link" href="/vendor">{t("home.register")}</Link>
    </div>
  </aside>;
}

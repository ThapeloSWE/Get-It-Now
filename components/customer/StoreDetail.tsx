"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useCart } from "../cart/CartProvider";
import { getSafeImageSource, ProductImage } from "./ProductImage";
import { useTheme } from "../useTheme";
import { calculateShelfPriceMinor } from "../../lib/pricing.ts";
import { useLocale } from "../LocaleProvider";

interface StoreProduct {
  id: string;
  name: string;
  description: string | null;
  item_type: "product" | "service";
  price_minor: number;
  is_available: boolean;
  image_url: string | null;
  category: string;
  prep_time_minutes: number;
  requires_custom_quote?: boolean;
  requires_buyer_collection?: boolean;
  collection_type?: "empties" | "crates" | "gas_cylinder" | "none";
  preparation_state?: "raw_butchery" | "hot_shisanyama" | null;
  livestock_class?: "poultry" | "smallstock" | "cattle" | null;
  item_weight_kg?: number | null;
  is_fuel_bundle?: boolean;
}

interface StoreInfo {
  id: string;
  display_name: string;
  district: string | null;
  banner_url: string | null;
  logo_url: string | null;
  operational_status: "open" | "paused" | "closed";
  vendor_type: "retail" | "service" | "hybrid";
  payout_schedule: "weekly" | "48h";
  service_delivery_mode: "on_site" | "house_call" | "both";
  items: StoreProduct[];
}

const commonCategories = [
  "Kota & Fast Food", "Groceries & Essentials", "Drinks & Snacks",
  "Hair & Beauty", "Hardware & Gas", "Services",
];

export function StoreDetail({ store }: { store: StoreInfo }) {
  const [category, setCategory] = useState("All");
  const [favoriteId, setFavoriteId] = useState<string | null>(null);
  const [favoriteLoading, setFavoriteLoading] = useState(false);
  const [notice, setNotice] = useState("");
  const [selectedService, setSelectedService] = useState<StoreProduct | null>(null);
  const [bookingMode, setBookingMode] = useState<"on_site" | "house_call">("on_site");
  const [bookForSomeoneElse, setBookForSomeoneElse] = useState(false);
  const [bookingSaving, setBookingSaving] = useState(false);
  const [bookingPins, setBookingPins] = useState<{ start: string; completion: string } | null>(null);
  const { addItem, items, subtotalMinor } = useCart();
  const { dark, toggleTheme } = useTheme();
  const { t } = useLocale();
  useEffect(() => {
    let active = true;
    void fetch("/api/account/favorites-lists").then(async (response) => {
      if (!response.ok) return;
      const payload = await response.json() as { lists?: Array<{ id: string; list_type: string; vendor_id: string | null }> };
      const favorite = payload.lists?.find((list) => list.list_type === "favorite_store" && list.vendor_id === store.id);
      if (active) setFavoriteId(favorite?.id ?? null);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [store.id]);

  useEffect(() => {
    const requestedServiceId = new URLSearchParams(window.location.search).get("book");
    if (!requestedServiceId) return;
    const service = store.items.find((item) =>
      item.id === requestedServiceId && item.item_type === "service" && item.is_available,
    );
    if (!service) return;
    setBookingMode(store.service_delivery_mode === "house_call" ? "house_call" : "on_site");
    setBookForSomeoneElse(false);
    setSelectedService(service);
  }, [store.items, store.service_delivery_mode]);

  async function toggleFavorite() {
    setFavoriteLoading(true);
    setNotice("");
    try {
      const response = favoriteId
        ? await fetch("/api/account/favorites-lists", {
          method: "DELETE",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ id: favoriteId }),
        })
        : await fetch("/api/account/favorites-lists", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ listType: "favorite_store", name: store.display_name, vendorId: store.id }),
        });
      if (!response.ok) {
        if (response.status === 401) throw new Error("Sign in to save favorite stores.");
        throw new Error("Favorite store could not be updated.");
      }
      if (favoriteId) setFavoriteId(null);
      else {
        const payload = await response.json() as { list?: { id: string } };
        if (!payload.list?.id) throw new Error("Favorite response was invalid.");
        setFavoriteId(payload.list.id);
      }
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : "Favorite store could not be updated.");
    } finally {
      setFavoriteLoading(false);
    }
  }

  async function submitBooking(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedService) return;
    const form = new FormData(event.currentTarget);
    setBookingSaving(true);
    setNotice("");
    try {
      const localTime = String(form.get("scheduledStart") ?? "");
      const response = await fetch("/api/vendor/bookings", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          vendorId: store.id,
          catalogItemId: selectedService.id,
          bookingMode,
          scheduledStart: new Date(localTime).toISOString(),
          intakeAnswers: {
            notes: String(form.get("notes") ?? "").trim(),
            bookForSomeoneElse,
            ...(bookForSomeoneElse ? {
              recipientName: String(form.get("recipientName") ?? "").trim(),
              recipientPhone: String(form.get("recipientPhone") ?? "").trim(),
            } : {}),
          },
        }),
      });
      const payload = await response.json() as { booking?: { status?: string; start_pin?: string; completion_pin?: string }; error?: string };
      if (!response.ok) {
        if (response.status === 401) throw new Error(t("store.bookingSignInRequired"));
        throw new Error(payload.error ?? t("store.bookingFailed"));
      }
      if (!payload.booking?.start_pin || !payload.booking.completion_pin) throw new Error(t("store.bookingPinsIncomplete"));
      setBookingPins({ start: payload.booking.start_pin, completion: payload.booking.completion_pin });
      setNotice(payload.booking.status === "quote_requested" ? t("store.quoteSuccess") : t("store.bookingSuccess"));
      setSelectedService(null);
      setBookForSomeoneElse(false);
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : t("store.bookingFailed"));
    } finally {
      setBookingSaving(false);
    }
  }
  const availableItems = store.items.filter((item) => item.is_available);
  const categories = useMemo(() => [
    "All",
    ...new Set([...commonCategories, ...availableItems.map((item) => item.category)].filter((value) => value !== "General")),
    ...(availableItems.some((item) => item.category === "General") ? ["General"] : []),
  ], [availableItems]);
  const shownItems = category === "All"
    ? availableItems
    : availableItems.filter((item) => item.category === category);
  const prepValues = availableItems.map((item) => item.prep_time_minutes).filter((value) => value > 0);
  const averagePrep = prepValues.length ? Math.round(prepValues.reduce((sum, value) => sum + value, 0) / prepValues.length) : null;
  const bannerUrl = getSafeImageSource(store.banner_url);
  const logoUrl = getSafeImageSource(store.logo_url);

  return <div className="store-detail" data-theme={dark ? "dark" : "light"}>
    <header className="store-detail-header">
      <Link href="/" className="store-back-link">← All stores</Link>
      <div className="store-detail-actions">
        <button type="button" onClick={toggleTheme} aria-pressed={dark}>{dark ? "Day mode" : "Night mode"}</button>
        <button type="button" onClick={() => void toggleFavorite()} disabled={favoriteLoading}
          aria-pressed={favoriteId !== null} aria-label={favoriteId ? "Remove from favorites" : "Save to favorites"}>
          {favoriteId ? "♥ Saved" : "♡ Save"}
        </button>
        <Link href="/cart" className="store-cart-link">Cart · {items.reduce((sum, item) => sum + item.quantity, 0)} · R{(subtotalMinor / 100).toFixed(2)}</Link>
      </div>
    </header>
    {notice && <p role="status" className="store-empty-category">{notice}</p>}
    {bookingPins && <section className="store-empty-category" aria-label={t("store.bookingPinsLabel")}>
      <strong>{t("store.keepPins")}</strong>
      <p>{t("store.startPin")}: <strong>{bookingPins.start}</strong></p>
      <p>{t("store.completionPin")}: <strong>{bookingPins.completion}</strong></p>
      <button type="button" onClick={() => setBookingPins(null)}>{t("store.bookingDismiss")}</button>
    </section>}
    <section className="store-hero" style={bannerUrl ? { backgroundImage: `linear-gradient(90deg, rgba(9,9,11,.88), rgba(9,9,11,.2)), url("${bannerUrl}")` } : undefined}>
      <div className="store-hero-content">
        {logoUrl && <img className="store-hero-logo" src={logoUrl} alt="" />}
        <div>
          <p className="admin-eyebrow">LOCAL STORE</p>
          <h1>{store.display_name}</h1>
          <div className="store-hero-badges">
            <span>{store.district ?? "Jane Furse · Sekhukhune"}</span>
            <span>{store.operational_status === "open" ? "Open for orders" : `Currently ${store.operational_status}`}</span>
            <span>{averagePrep ? `Typical prep ~${averagePrep} min` : "Prep time varies"}</span>
          </div>
        </div>
      </div>
    </section>
    <div className="store-detail-layout">
      <section className="store-catalog">
        <div className="store-catalog-heading">
          <div><p className="admin-eyebrow">THE CATALOG</p><h2>Shop this store</h2></div>
          <span>{availableItems.length} available</span>
        </div>
        <div className="store-category-pills" role="group" aria-label="Filter products by category">
          {categories.map((item) => <button
            type="button"
            className={category === item ? "active" : ""}
            aria-pressed={category === item}
            onClick={() => setCategory(item)}
            key={item}
          >{item}</button>)}
        </div>
        {shownItems.length === 0
          ? <p className="store-empty-category">No available items in this category yet.</p>
          : <div className="store-product-grid">{shownItems.map((item) => {
            const quantity = items.find((line) => line.catalogItemId === item.id)?.quantity ?? 0;
            const buyerPriceMinor = item.item_type === "product"
              ? calculateShelfPriceMinor(item.price_minor, store.payout_schedule === "48h" ? "48h" : "weekly")
              : item.price_minor;
            return <article className="store-product-card" key={item.id}>
              <ProductImage imageUrl={item.image_url} name={item.name} category={item.category} />
              <div className="store-product-info">
                <span className="store-product-category">{item.category}</span>
                {item.item_type === "product"
                  ? <h3><Link href={`/products/${item.id}`}>{item.name}</Link></h3>
                  : <h3>{item.name}</h3>}
                {item.description && <p>{item.description}</p>}
                <div className="store-product-buy">
                  <strong>R {(buyerPriceMinor / 100).toFixed(2)}</strong>
                  {item.item_type === "service"
                    ? <button type="button" disabled={store.operational_status !== "open"} onClick={() => {
                      setBookingMode(store.service_delivery_mode === "house_call" ? "house_call" : "on_site");
                      setBookForSomeoneElse(false);
                      setSelectedService(item);
                    }}>{item.requires_custom_quote ? t("store.requestQuote") : t("store.bookService")}</button>
                    : <button type="button" disabled={store.operational_status !== "open" || quantity >= 99} onClick={() => addItem({
                    catalogItemId: item.id,
                    vendorId: store.id,
                    vendorName: store.display_name,
                    name: item.name,
                    priceMinor: buyerPriceMinor,
                    basePriceMinor: item.price_minor,
                    imageUrl: item.image_url,
                    category: item.category,
                    requiresBuyerCollection: item.requires_buyer_collection ?? false,
                    collectionType: item.collection_type ?? "none",
                    preparationState: item.preparation_state ?? null,
                  })}>{quantity ? `Add · ${quantity} in cart` : "Add to cart"}</button>}
                </div>
              </div>
            </article>;
          })}</div>}
      </section>
      <aside className="store-cart-sidebar">
        <p className="admin-eyebrow">YOUR CART</p>
        <h2>{items.length ? `${items.length} item types` : "Start your order"}</h2>
        {items.length > 0 && <p>{items.filter((item) => item.vendorId === store.id).map((item) => `${item.quantity} × ${item.name}`).join(" · ") || "Your cart has items from other stores."}</p>}
        <div><span>Cart subtotal</span><strong>R {(subtotalMinor / 100).toFixed(2)}</strong></div>
        <Link href="/cart">Review cart →</Link>
        <p className="store-cart-note">Delivery is calculated at checkout. No cash on delivery.</p>
      </aside>
    </div>
    {selectedService && <div className="store-booking-backdrop">
      <section className="store-booking-modal" role="dialog" aria-modal="true" aria-labelledby="service-booking-title">
        <button type="button" className="store-booking-close" onClick={() => {
          setSelectedService(null);
          setBookForSomeoneElse(false);
        }} aria-label={t("store.bookingClose")}>×</button>
        <h2 id="service-booking-title">{selectedService.requires_custom_quote
          ? t("store.quoteTitle")
          : t("store.bookingTitle").replace("{service}", selectedService.name)}</h2>
        <p>{t("store.bookingPrice").replace("{price}", (selectedService.price_minor / 100).toFixed(2))}</p>
        <form className="store-booking-form" onSubmit={(event) => void submitBooking(event)}>
          <label>{t("store.bookingLocation")}
            <select value={bookingMode} onChange={(event) => setBookingMode(event.target.value as "on_site" | "house_call")}>
              {store.service_delivery_mode !== "house_call" && <option value="on_site">{t("store.atProvider")}</option>}
              {store.service_delivery_mode !== "on_site" && <option value="house_call">{t("store.houseCall")}</option>}
            </select>
          </label>
          <label>{t("store.bookingDateTime")}
            <input name="scheduledStart" type="datetime-local" required />
          </label>
          <label className="store-booking-recipient-toggle">
            <input type="checkbox" checked={bookForSomeoneElse}
              onChange={(event) => setBookForSomeoneElse(event.target.checked)} />
            {t("store.bookForSomeoneElse")}
          </label>
          {bookForSomeoneElse && <>
            <label>{t("store.recipientName")}
              <input name="recipientName" type="text" autoComplete="name" maxLength={120} required />
            </label>
            <label>{t("store.recipientPhone")}
              <input name="recipientPhone" type="tel" autoComplete="tel" inputMode="tel" maxLength={32}
                placeholder="071 234 5678" required />
            </label>
          </>}
          <label>{t("store.intakeNotes")}
            <textarea name="notes" maxLength={2000} placeholder={t("store.intakePlaceholder")} />
          </label>
          <button type="submit" disabled={bookingSaving}>{bookingSaving ? t("store.bookingSending") : t("store.bookingSubmit")}</button>
        </form>
      </section>
    </div>}
  </div>;
}

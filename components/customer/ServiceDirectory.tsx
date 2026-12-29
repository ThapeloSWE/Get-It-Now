"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { localeHtmlLanguage, type TranslationKey } from "../../lib/i18n";
import { getServiceCategoryId, getServiceImageFallback, serviceCategories, type ServiceCategoryId } from "../../lib/services/catalog";
import { ProductImage } from "./ProductImage";
import { useLocale } from "../LocaleProvider";

interface ServiceItem {
  id: string;
  name: string;
  description: string | null;
  price_minor: number;
  image_url: string | null;
  category: string;
  item_type: "product" | "service";
  is_available: boolean;
}

interface ServiceVendor {
  id: string;
  display_name: string;
  district: string | null;
  distance_m: number;
  catalog_items: ServiceItem[];
}

interface BuyerBooking {
  id: string;
  vendor_id: string;
  catalog_item_id: string | null;
  vendor_name: string | null;
  vendor_district: string | null;
  service_name: string | null;
  recipient_name: string | null;
  booking_mode: "on_site" | "house_call";
  scheduled_start: string;
  scheduled_end: string;
  status: string;
  deposit_minor: number;
  total_minor: number;
}

export function ServiceDirectory() {
  const { locale, t } = useLocale();
  const [vendors, setVendors] = useState<ServiceVendor[]>([]);
  const [activeView, setActiveView] = useState<"discover" | "bookings">("discover");
  const [selectedCategory, setSelectedCategory] = useState<ServiceCategoryId | null>(null);
  const [search, setSearch] = useState("");
  const [district, setDistrict] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [bookings, setBookings] = useState<BuyerBooking[]>([]);
  const [bookingsLoading, setBookingsLoading] = useState(false);
  const [bookingsLoaded, setBookingsLoaded] = useState(false);
  const [bookingsError, setBookingsError] = useState<"authentication_required" | "unavailable" | "">("");
  const [bookingsReloadKey, setBookingsReloadKey] = useState(0);

  useEffect(() => {
    const requestedCategory = new URLSearchParams(window.location.search).get("category");
    const match = serviceCategories.find((category) => category.id === requestedCategory && category.id !== "other");
    if (match) setSelectedCategory(match.id);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError(false);
    void fetch("/api/vendors?lat=-24.7603&lng=29.8697", { signal: controller.signal })
      .then(async (response) => {
        const payload: unknown = await response.json();
        if (!response.ok || !isVendorPayload(payload)) throw new Error("service_directory_unavailable");
        setVendors(payload.vendors);
      })
      .catch((reason: unknown) => {
        if (reason instanceof Error && reason.name === "AbortError") return;
        setLoadError(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [reloadKey]);

  useEffect(() => {
    if (activeView !== "bookings" || bookingsLoaded) return;
    const controller = new AbortController();
    setBookingsLoading(true);
    setBookingsError("");
    void fetch("/api/account/bookings", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const payload: unknown = await response.json();
        if (response.status === 401) {
          setBookingsError("authentication_required");
          return;
        }
        if (!response.ok || !isBookingPayload(payload)) {
          throw new Error("customer_bookings_unavailable");
        }
        setBookings(payload.bookings);
        setBookingsLoaded(true);
      })
      .catch((reason: unknown) => {
        if (reason instanceof Error && reason.name === "AbortError") return;
        setBookingsError("unavailable");
      })
      .finally(() => {
        if (!controller.signal.aborted) setBookingsLoading(false);
      });
    return () => controller.abort();
  }, [activeView, bookingsLoaded, bookingsReloadKey]);

  const services = useMemo(() => vendors.flatMap((vendor) =>
    vendor.catalog_items
      .filter((item) => item.is_available && item.item_type === "service")
      .map((item) => ({ vendor, item })),
  ), [vendors]);
  const districts = useMemo(
    () => Array.from(new Set(vendors.map((vendor) => vendor.district).filter((value): value is string => Boolean(value)))).sort((a, b) => a.localeCompare(b)),
    [vendors],
  );
  const visibleServices = useMemo(() => services
    .filter(({ vendor, item }) =>
      (!selectedCategory || getServiceCategoryId(item) === selectedCategory)
      && (!district || vendor.district === district)
      && (!search.trim() || [item.name, item.description, item.category, vendor.display_name, vendor.district]
        .some((value) => value?.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))),
    )
    .sort((left, right) => left.vendor.distance_m - right.vendor.distance_m),
  [district, search, selectedCategory, services]);

  const categoryCounts = useMemo(() => new Map(serviceCategories.map((category) => [
    category.id,
    new Set(services
      .filter(({ item }) => getServiceCategoryId(item) === category.id)
      .map(({ vendor }) => vendor.id)).size,
  ])), [services]);

  function selectCategory(category: ServiceCategoryId) {
    setSelectedCategory(category);
    setSearch("");
    setDistrict("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function showDiscover() {
    setActiveView("discover");
    setSelectedCategory(null);
  }

  const selectedCategoryInfo = serviceCategories.find((category) => category.id === selectedCategory);
  const listingCount = selectedCategory ? categoryCounts.get(selectedCategory) ?? 0 : services.length;
  const dateLocale = localeHtmlLanguage(locale);

  return <section className="service-directory" aria-label={t("services.title")}>
    <nav className="service-directory-tabs" aria-label={t("services.views")}>
      <div role="tablist">
        <button type="button" role="tab" aria-selected={activeView === "discover"}
          onClick={showDiscover}>{t("services.discover")}</button>
        <button type="button" role="tab" aria-selected={activeView === "bookings"}
          onClick={() => setActiveView("bookings")}>
          {t("services.myBookings")}
          {bookings.length > 0 && <span className="service-directory-count">{bookings.length}</span>}
        </button>
      </div>
      <Link className="cart-checkout-link" href="/login?next=%2Fvendor%2Fonboarding&role=vendor&mode=signup">
        {t("services.register")}
      </Link>
    </nav>

    {activeView === "discover" ? <>
      <header className="service-directory-hero">
        <div>
          <span className="service-directory-eyebrow">{t("services.stepPill")}</span>
          <h1>{t("services.heroTitle")}</h1>
          <p>{t("services.heroDescription")}</p>
          <div className="service-directory-trust">
            <span>{t("services.trustDistance")}</span>
            <span>{t("services.trustEscrow")}</span>
            <span>{t("services.trustDatabase")}</span>
          </div>
        </div>
        <Link className="portal-primary" href="/login?next=%2Fvendor%2Fonboarding&role=vendor&mode=signup">
          {t("services.listBusiness")}
        </Link>
      </header>

      {!selectedCategory ? <>
        <div className="service-directory-section-heading">
          <h2>{t("services.chooseCategory")}</h2>
          <span>{t("services.categoryCount").replace("{count}", String(serviceCategories.length - 1))}</span>
        </div>
        {loadError && <div className="service-directory-state" role="alert">
          <p>{t("services.loadError")}</p>
          <button type="button" onClick={() => setReloadKey((value) => value + 1)}>{t("services.tryAgain")}</button>
        </div>}
        <div className="service-category-grid">
          {serviceCategories.filter((category) => category.id !== "other").map((category) => (
            <button type="button" className="service-category-card" key={category.id}
              onClick={() => selectCategory(category.id)}>
              <span className="service-category-cover">
                {category.image
                  ? <img src={category.image} alt="" loading="lazy" />
                  : <span className="service-category-symbol" aria-hidden="true">{category.symbol}</span>}
                <span className="service-category-count">
                  {loading ? "—" : categoryCounts.get(category.id) ?? 0}
                </span>
              </span>
              <span className="service-category-copy">
                <strong>{t(category.labelKey)}</strong>
                <span>{t("services.browseCategory")}</span>
              </span>
            </button>
          ))}
        </div>
        {loading && <p className="service-directory-state" role="status">{t("services.loading")}</p>}
        {!loading && !loadError && services.length === 0 && (
          <p className="service-directory-footnote">{t("services.empty")}</p>
        )}
      </> : <>
        <div className="service-directory-category-header">
          <button type="button" className="service-directory-back" onClick={showDiscover}>
            {t("services.backCategories")}
          </button>
          <div>
            <p className="service-directory-eyebrow">{t("services.stepFilter")}</p>
            <h2>{t(selectedCategoryInfo?.labelKey ?? ("services.categoryOther" as TranslationKey))}</h2>
          </div>
          <span className="service-directory-provider-count">
            {t("services.providerCount").replace("{count}", String(listingCount))}
          </span>
        </div>
        {selectedCategoryInfo?.image && <header className="service-directory-selected-cover"
          style={{ backgroundImage: `linear-gradient(90deg, rgba(9,9,11,.88), rgba(9,9,11,.24)), url("${selectedCategoryInfo.image}")` }}>
          <p className="service-directory-eyebrow">{t("services.stepFilter")}</p>
          <h2>{t(selectedCategoryInfo.labelKey)}</h2>
        </header>}
        <div className="service-directory-filters">
          <label>
            <span>{t("services.searchLabel")}</span>
            <input value={search} onChange={(event) => setSearch(event.target.value)}
              placeholder={t("services.searchPlaceholder")} />
          </label>
          <label>
            <span>{t("services.areaLabel")}</span>
            <select value={district} onChange={(event) => setDistrict(event.target.value)}>
              <option value="">{t("services.allAreas")}</option>
              {districts.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
        </div>
        <div className="service-directory-section-heading">
          <h2>{t("services.closestProviders")}</h2>
          <span>{t("services.trustDistance")}</span>
        </div>
        {loading && <p className="service-directory-state" role="status">{t("services.loading")}</p>}
        {!loading && loadError && <div className="service-directory-state" role="alert">
          <p>{t("services.loadError")}</p>
          <button type="button" onClick={() => setReloadKey((value) => value + 1)}>{t("services.tryAgain")}</button>
        </div>}
        {!loading && !loadError && visibleServices.length === 0 && (
          <div className="service-directory-state">
            <p>{services.length ? t("services.noMatches") : t("services.empty")}</p>
            {listingCount === 0 && <Link href="/login?next=%2Fvendor%2Fonboarding&role=vendor&mode=signup">
              {t("services.listBusiness")}
            </Link>}
          </div>
        )}
        {!loading && !loadError && visibleServices.length > 0 && (
          <div className="service-directory-grid">
            {visibleServices.map(({ vendor, item }) => (
              <article className="service-directory-card" key={`${vendor.id}:${item.id}`}>
                <ProductImage imageUrl={item.image_url || getServiceImageFallback(item)} name={item.name} category={item.category} />
                <div className="service-directory-copy">
                  <span className="service-directory-category">{t(categoryLabelKey(item))}</span>
                  <h3>{item.name}</h3>
                  <p className="service-directory-provider">{vendor.display_name} · {vendor.district ?? t("services.areaUnavailable")}</p>
                  <span className="service-directory-distance">
                    {t("services.distance").replace("{distance}", (vendor.distance_m / 1000).toFixed(1))}
                  </span>
                  {item.description && <p>{item.description}</p>}
                  <div className="service-directory-card-footer">
                    <strong>{t("services.fromPrice").replace("{price}", (item.price_minor / 100).toFixed(2))}</strong>
                    <Link href={`/stores/${vendor.id}?book=${encodeURIComponent(item.id)}`}>
                      {t("services.book")}
                    </Link>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </>}
    </> : <section className="service-bookings-view" aria-label={t("services.myBookings")}>
      <div className="service-directory-section-heading">
        <h1>{t("services.myBookings")}</h1>
        <p>{t("services.bookingsNote")}</p>
      </div>
      {bookingsLoading && <p className="service-directory-state" role="status">{t("services.bookingsLoading")}</p>}
      {bookingsError && <div className="service-directory-state" role="alert">
        <p>{t(bookingsError === "authentication_required" ? "services.bookingsSignIn" : "services.bookingsLoadError")}</p>
        {bookingsError === "authentication_required"
          ? <Link className="cart-checkout-link" href="/login?next=%2Fservices">{t("auth.passwordSubmit")}</Link>
          : <button type="button" onClick={() => {
            setBookingsLoaded(false);
            setBookingsReloadKey((value) => value + 1);
          }}>{t("services.tryAgain")}</button>}
      </div>}
      {!bookingsLoading && !bookingsError && bookingsLoaded && bookings.length === 0 && (
        <p className="service-directory-state">{t("services.bookingsEmpty")}</p>
      )}
      {!bookingsLoading && !bookingsError && bookings.map((booking) => (
        <article className="service-booking-card" key={booking.id}>
          <div>
            <span className="service-directory-category">{bookingStatusKey(booking.status) ? t(bookingStatusKey(booking.status)!) : booking.status}</span>
            <h2>{booking.service_name ?? t("services.bookingService")}</h2>
            <p className="service-directory-provider">
              {booking.vendor_name ?? t("services.bookingProvider")}
              {booking.vendor_district ? ` · ${booking.vendor_district}` : ""}
            </p>
            <p>{new Intl.DateTimeFormat(dateLocale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(booking.scheduled_start))}</p>
            <p>{t(booking.booking_mode === "house_call" ? "store.houseCall" : "store.atProvider")}</p>
            {booking.recipient_name && <p>{t("store.bookedFor")}: {booking.recipient_name}</p>}
          </div>
          <div className="service-booking-summary">
            <span>{t("services.deposit")}: R{(booking.deposit_minor / 100).toFixed(2)}</span>
            <strong>{t("services.total")}: R{(booking.total_minor / 100).toFixed(2)}</strong>
            <Link href={`/stores/${booking.vendor_id}`}>{t("services.viewProvider")}</Link>
          </div>
        </article>
      ))}
    </section>}
  </section>;
}

function categoryLabelKey(item: ServiceItem): TranslationKey {
  return serviceCategories.find((category) => category.id === getServiceCategoryId(item))?.labelKey
    ?? "services.categoryOther";
}

function bookingStatusKey(status: string): TranslationKey | null {
  switch (status) {
    case "requested":
    case "quote_requested":
    case "quoted": return "status.pending";
    case "confirmed": return "status.assigned";
    case "in_progress": return "status.inProgress";
    case "completed": return "status.completed";
    case "cancelled": return "services.bookingCancelled";
    case "no_show": return "services.bookingNoShow";
    default: return null;
  }
}

function isVendorPayload(value: unknown): value is { vendors: ServiceVendor[] } {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    && "vendors" in value && Array.isArray(value.vendors) && value.vendors.every(isServiceVendor);
}

function isServiceVendor(value: unknown): value is ServiceVendor {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    && "id" in value && typeof value.id === "string"
    && "display_name" in value && typeof value.display_name === "string"
    && "district" in value && (typeof value.district === "string" || value.district === null)
    && "distance_m" in value && typeof value.distance_m === "number" && Number.isFinite(value.distance_m)
    && "catalog_items" in value && Array.isArray(value.catalog_items)
    && value.catalog_items.every(isServiceItem);
}

function isServiceItem(value: unknown): value is ServiceItem {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    && "id" in value && typeof value.id === "string"
    && "name" in value && typeof value.name === "string"
    && "description" in value && (typeof value.description === "string" || value.description === null)
    && "price_minor" in value && typeof value.price_minor === "number" && Number.isSafeInteger(value.price_minor)
    && "image_url" in value && (typeof value.image_url === "string" || value.image_url === null)
    && "category" in value && typeof value.category === "string"
    && "item_type" in value && (value.item_type === "product" || value.item_type === "service")
    && "is_available" in value && typeof value.is_available === "boolean";
}

function isBookingPayload(value: unknown): value is { bookings: BuyerBooking[] } {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    && "bookings" in value && Array.isArray(value.bookings) && value.bookings.every(isBuyerBooking);
}

function isBuyerBooking(value: unknown): value is BuyerBooking {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    && "id" in value && typeof value.id === "string"
    && "vendor_id" in value && typeof value.vendor_id === "string"
    && "catalog_item_id" in value && (typeof value.catalog_item_id === "string" || value.catalog_item_id === null)
    && "vendor_name" in value && (typeof value.vendor_name === "string" || value.vendor_name === null)
    && "vendor_district" in value && (typeof value.vendor_district === "string" || value.vendor_district === null)
    && "service_name" in value && (typeof value.service_name === "string" || value.service_name === null)
    && "recipient_name" in value && (typeof value.recipient_name === "string" || value.recipient_name === null)
    && "booking_mode" in value && (value.booking_mode === "on_site" || value.booking_mode === "house_call")
    && "scheduled_start" in value && typeof value.scheduled_start === "string"
    && "scheduled_end" in value && typeof value.scheduled_end === "string"
    && "status" in value && typeof value.status === "string"
    && "deposit_minor" in value && typeof value.deposit_minor === "number"
    && "total_minor" in value && typeof value.total_minor === "number";
}

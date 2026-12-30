"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { CartSummary } from "../cart/CartSummary";
import { useCart } from "../cart/CartProvider";
import { createSupabaseBrowserClient } from "../../lib/supabase/browser";
import { useLocale } from "../LocaleProvider";
import {
  BNPL_MINIMUM_MINOR,
  COURIER_SURCHARGES_MINOR,
  DISTANCE_FEE_MINOR_PER_KM,
  EXTRA_STORE_FEES_MINOR,
  LIVE_VEHICLE_BASE_FEES_MINOR,
  MAX_TIP_MINOR,
  MINIMUM_BASKET_MINOR,
  SMALL_BASKET_SERVICE_FEE_MINOR,
} from "../../lib/constants.ts";

interface QuoteVendor {
  vendor_id: string;
  payout_tier: string;
  item_subtotal_minor: number;
  commission_minor: number;
  vendor_share_minor: number;
}

interface Quote {
  rule_version: string;
  vendor_count: number;
  volume_l: number;
  vehicle_class: string;
  distance_m: number;
  items_total_minor: number;
  shelf_markup_minor: number;
  vendor_payout_minor: number;
  base_fee_minor: number;
  vehicle_base_fee_minor: number;
  checkout_fee_minor: number;
  batching_fee_minor: number;
  distance_fee_minor: number;
  delivery_fee_minor: number;
  reverse_trip_fee_minor: number;
  tips_minor: number;
  total_minor: number;
  vendors: QuoteVendor[];
}

interface QuoteResponse {
  quote: Quote;
  route_source: string;
  expires_at: string;
}

interface BuyerAddress {
  id: string;
  label: string;
  province: string | null;
  district: string | null;
  street_address: string;
  landmark_notes: string | null;
  latitude: number | null;
  longitude: number | null;
  handover_preference: "direct" | "gate" | "security";
  is_default: boolean;
}

const money = (minor: number) => `R${(minor / 100).toFixed(2)}`;
type PaymentRail = "instant_eft" | "payshap" | "capitec_pay" | "card" | "wallet" | "bnpl" | "apple_pay" | "google_pay";

function isQuoteResponse(value: unknown): value is QuoteResponse {
  if (!value || typeof value !== "object") return false;
  const result = value as Partial<QuoteResponse>;
  const quote = result.quote;
  if (!quote || typeof quote !== "object" || !Array.isArray(quote.vendors)) return false;
  const amounts = [
    quote.vendor_count,
    quote.volume_l,
    quote.distance_m,
    quote.items_total_minor,
    quote.shelf_markup_minor,
    quote.vendor_payout_minor,
    quote.base_fee_minor,
    quote.vehicle_base_fee_minor,
    quote.checkout_fee_minor,
    quote.batching_fee_minor,
    quote.distance_fee_minor,
    quote.delivery_fee_minor,
    quote.reverse_trip_fee_minor,
    quote.tips_minor,
    quote.total_minor,
  ];
  return amounts.every((amount) => typeof amount === "number" && Number.isSafeInteger(amount) && amount >= 0)
    && typeof quote.vehicle_class === "string"
    && typeof quote.rule_version === "string"
    && quote.vendors.every((vendor) =>
      vendor !== null
      && typeof vendor === "object"
      && typeof vendor.vendor_id === "string"
      && typeof vendor.payout_tier === "string"
      && Number.isSafeInteger(vendor.item_subtotal_minor)
      && Number.isSafeInteger(vendor.commission_minor)
      && Number.isSafeInteger(vendor.vendor_share_minor))
    && typeof result.route_source === "string"
    && typeof result.expires_at === "string"
    && Number.isFinite(Date.parse(result.expires_at));
}

export function CheckoutForm() {
  const { items, baseSubtotalMinor } = useCart();
  const { t } = useLocale();
  const containsAlcohol = items.some((item) => item.category?.toLowerCase() === "alcohol");
  const returnableItems = items.filter((item) => item.requiresBuyerCollection === true);
  const extraStops = Math.max(new Set(items.map((item) => item.vendorId)).size - 1, 0);
  const [online, setOnline] = useState(false);
  const [quoting, setQuoting] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [addressMessage, setAddressMessage] = useState("");
  const [tipRand, setTipRand] = useState("0.00");
  const [rail, setRail] = useState<PaymentRail>("instant_eft");
  const bnplEnabled = process.env.NEXT_PUBLIC_ENABLE_BNPL_RAIL?.trim().toLowerCase() === "true";
  const [vehicleClass, setVehicleClass] = useState<"walker" | "bicycle" | "e_bike" | "motorbike" | "car" | "bakkie" | "truck">("bicycle");
  const [courierOption, setCourierOption] = useState<"standard_batch" | "priority_express">("standard_batch");
  const [walletBalanceMinor, setWalletBalanceMinor] = useState(0);
  const [useWallet, setUseWallet] = useState(false);
  const [couponCode, setCouponCode] = useState("");
  const [couponLoading, setCouponLoading] = useState(false);
  const [couponMessage, setCouponMessage] = useState("");
  const [couponDiscountMinor, setCouponDiscountMinor] = useState(0);
  const [handoverPreference, setHandoverPreference] = useState<"direct" | "gate" | "security">("direct");
  const [cutleryOptIn, setCutleryOptIn] = useState(false);
  const [itemNotes, setItemNotes] = useState<Record<string, string>>({});
  const [substitutionRules, setSubstitutionRules] = useState<Record<string, "contact_first" | "closest_match" | "auto_refund">>({});
  const [dropoff, setDropoff] = useState<{ latitude: number; longitude: number } | null>(null);
  const [latitudeInput, setLatitudeInput] = useState("");
  const [longitudeInput, setLongitudeInput] = useState("");
  const [savedAddresses, setSavedAddresses] = useState<BuyerAddress[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState("");
  const [addressLoading, setAddressLoading] = useState(true);
  const [buyingForSomeoneElse, setBuyingForSomeoneElse] = useState(false);
  const [recipientName, setRecipientName] = useState("");
  const [recipientPhone, setRecipientPhone] = useState("");
  const [dropoffAddress, setDropoffAddress] = useState("");
  const [dropoffLandmark, setDropoffLandmark] = useState("");
  const [addressLabel, setAddressLabel] = useState("Home");
  const [saveAsAddress, setSaveAsAddress] = useState(false);
  const [savingAddress, setSavingAddress] = useState(false);
  const [result, setResult] = useState<QuoteResponse | null>(null);
  const [reverseTrip, setReverseTrip] = useState(false);
  const [collectionCount, setCollectionCount] = useState("1");
  const [collectionNotes, setCollectionNotes] = useState("");
  const [ageVerified, setAgeVerified] = useState(false);

  useEffect(() => {
    setOnline(navigator.onLine);
    const handleOnline = () => setOnline(true);
    const handleOffline = () => setOnline(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  useEffect(() => {
    let active = true;
    void fetch("/api/account/addresses", { cache: "no-store" })
      .then(async (response) => {
        if (response.status === 401) return [];
        const payload: unknown = await response.json();
        if (!response.ok || !payload || typeof payload !== "object"
          || !("addresses" in payload) || !Array.isArray(payload.addresses)
          || !payload.addresses.every(isBuyerAddress)) {
          throw new Error("Saved delivery addresses could not be loaded.");
        }
        return payload.addresses;
      })
      .then((addresses: BuyerAddress[]) => {
        if (!active) return;
        setSavedAddresses(addresses);
        const defaultAddress = addresses.find((address) => address.is_default);
        if (!buyingForSomeoneElse && defaultAddress) applySavedAddress(defaultAddress);
      })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : "Saved delivery addresses could not be loaded.");
      })
      .finally(() => {
        if (active) setAddressLoading(false);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    setResult(null);
  }, [items, tipRand, reverseTrip, dropoff, dropoffAddress, dropoffLandmark, recipientName, recipientPhone, buyingForSomeoneElse]);

  useEffect(() => {
    if (rail === "bnpl" && (!bnplEnabled || !result || result.quote.total_minor < 10000)) {
      setRail("instant_eft");
    }
  }, [rail, result, bnplEnabled]);

  async function requestQuote() {
    setError("");
    setResult(null);
    if (!online) { setError("You are offline. Reconnect before requesting a quote."); return; }
    if (items.length === 0) { setError("Add at least one item before checkout."); return; }
    if (new Set(items.map((item) => item.vendorId)).size > 3) {
      setError("A delivery route can include up to 3 vendor stops.");
      return;
    }
    if (!dropoff || !Number.isFinite(dropoff.latitude) || !Number.isFinite(dropoff.longitude)) {
      setError("Choose a saved address, use this device's location, or enter the delivery map coordinates.");
      return;
    }
    if (!dropoffAddress.trim() && !dropoffLandmark.trim()) {
      setError("Enter a street address or a clear delivery landmark.");
      return;
    }
    if (buyingForSomeoneElse && (!recipientName.trim() || !isValidRecipientPhone(recipientPhone))) {
      setError("Enter the recipient's name and a valid phone number.");
      return;
    }
    const tipValue = Number(tipRand);
    if (!Number.isFinite(tipValue) || tipValue < 0 || tipValue > 1000) {
      setError(`Enter a tip between R0 and ${money(MAX_TIP_MINOR)}.`);
      return;
    }

    setQuoting(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) {
        window.location.assign("/login?next=%2Fcheckout");
        return;
      }
      const walletResponse = await fetch("/api/payments/wallet", {
        headers: { authorization: `Bearer ${session.access_token}` },
        cache: "no-store",
      });
      if (walletResponse.ok) {
        const wallet: unknown = await walletResponse.json();
        if (wallet && typeof wallet === "object" && "wallet_balance_minor" in wallet
          && typeof wallet.wallet_balance_minor === "number"
          && Number.isSafeInteger(wallet.wallet_balance_minor)
          && wallet.wallet_balance_minor >= 0) {
          setWalletBalanceMinor(wallet.wallet_balance_minor);
        }
      }
      const response = await fetch("/api/quote", {
        method: "POST",
        headers: {
          authorization: `Bearer ${session.access_token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          items: items.map((item) => ({ catalog_item_id: item.catalogItemId, quantity: item.quantity })),
          dropoff,
          tip_minor: Math.round(tipValue * 100),
          vehicle_class: vehicleClass,
          courier_option: courierOption,
          extra_stops: extraStops,
          reverse_trip: reverseTrip,
        }),
      });
      const payload: unknown = await response.json();
      if (!response.ok) {
        const code = payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string"
          ? payload.error
          : "Quote could not be calculated.";
        throw new Error(code);
      }
      if (!isQuoteResponse(payload)) throw new Error("The server returned an invalid quote.");
      setResult(payload);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Quote could not be calculated.");
    } finally {
      setQuoting(false);
    }
  }

  async function previewCoupon() {
    setCouponMessage("");
    setCouponDiscountMinor(0);
    if (!couponCode.trim()) {
      setCouponMessage("Enter a coupon or voucher code.");
      return;
    }
    if (!result) {
      setCouponMessage("Get a delivery quote before applying a coupon.");
      return;
    }
    setCouponLoading(true);
    try {
      const response = await fetch("/api/coupons/preview", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          code: couponCode.trim(),
          itemsSubtotalMinor: result.quote.items_total_minor,
          deliveryMinor: result.quote.delivery_fee_minor,
          rail,
          vehicleClass,
        }),
      });
      const payload: unknown = await response.json();
      if (!response.ok) {
        const code = payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string"
          ? payload.error : "coupon_preview_failed";
        setCouponMessage(code);
        return;
      }
      if (!payload || typeof payload !== "object") {
        setCouponMessage("The coupon returned an invalid discount.");
        return;
      }
      const couponPayload=payload as Record<string,unknown>;
      if (typeof couponPayload.discount_minor !== "number"
        || !Number.isSafeInteger(couponPayload.discount_minor)
        || couponPayload.discount_minor < 0) {
        setCouponMessage("The coupon returned an invalid discount.");
        return;
      }
      setCouponDiscountMinor(couponPayload.discount_minor);
      setCouponMessage(`Coupon applied: -${money(couponPayload.discount_minor)}`);
    } catch {
      setCouponMessage("The coupon could not be verified.");
    } finally {
      setCouponLoading(false);
    }
  }

  async function submitCheckout() {
    setError("");
    if (!online) { setError("You are offline. Reconnect before checkout."); return; }
    if (items.length === 0) { setError("Add at least one item before checkout."); return; }
    if (new Set(items.map((item) => item.vendorId)).size > 3) {
      setError("A delivery route can include up to 3 vendor stops.");
      return;
    }
    if (!dropoff || !result) { setError("Get a delivery quote before continuing."); return; }
    if (!dropoffAddress.trim() && !dropoffLandmark.trim()) {
      setError("Enter a street address or a clear delivery landmark.");
      return;
    }
    if (buyingForSomeoneElse && (!recipientName.trim() || !isValidRecipientPhone(recipientPhone))) {
      setError("Enter the recipient's name and a valid phone number.");
      return;
    }
    if (containsAlcohol && !ageVerified) { setError(t("checkout.ageRequired")); return; }
    if (reverseTrip && (!Number.isInteger(Number(collectionCount)) || Number(collectionCount) < 1 || !collectionNotes.trim())) {
      setError("Enter the number of returnable items and collection notes.");
      return;
    }
    setSubmitting(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) {
        window.location.assign("/login?next=%2Fcheckout");
        return;
      }
      const tipMinor = Math.round(Number(tipRand) * 100);
      const response = await fetch("/api/payments/initiate", {
        method: "POST",
        headers: { authorization: `Bearer ${session.access_token}`, "content-type": "application/json" },
        body: JSON.stringify({
          items: items.map((item) => ({
            catalog_item_id: item.catalogItemId,
            quantity: item.quantity,
            note: itemNotes[item.catalogItemId] ?? "",
            substitution_rule: substitutionRules[item.catalogItemId] ?? "contact_first",
          })),
          dropoff,
          tip_minor: tipMinor,
          provider: rail === "wallet" ? "wallet" : rail === "bnpl" ? "ozow" : rail === "payshap" || rail === "capitec_pay" ? "ozow" : rail === "card" ? "ikhokha" : "ikhokha",
          rail,
          vehicle_class: vehicleClass,
          courier_option: courierOption,
          extra_stops: extraStops,
          reverse_trip: reverseTrip,
          collection_count: reverseTrip ? Number(collectionCount) : 0,
          collection_notes: reverseTrip ? collectionNotes.trim() : "",
          age_verified: containsAlcohol && ageVerified,
          wallet_applied_minor: useWallet ? Math.min(walletBalanceMinor, Math.max(0, result.quote.total_minor - couponDiscountMinor)) : 0,
          coupon_code: couponCode.trim() || undefined,
          preferences: {
            fulfillment_mode: "delivery",
            handover_preference: handoverPreference,
            cutlery_opt_in: cutleryOptIn,
            dropoff_address: dropoffAddress.trim(),
            dropoff_landmark: dropoffLandmark.trim(),
            is_gift_order: buyingForSomeoneElse,
            ...(buyingForSomeoneElse && {
              recipient_name: recipientName.trim(),
              recipient_phone: recipientPhone.trim(),
            }),
          },
          client_request_id: crypto.randomUUID(),
        }),
      });
      const payload: unknown = await response.json();
      if (!response.ok) {
        const code = payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string"
          ? payload.error
          : "Checkout could not be completed.";
        throw new Error(code);
      }
      if (!payload || typeof payload !== "object"
        || !("payment_reference" in payload) || typeof payload.payment_reference !== "string") {
        throw new Error("The payment service returned an invalid response.");
      }
      if ("payment_url" in payload && typeof payload.payment_url === "string") {
        window.location.assign(payload.payment_url);
      } else if ("payment_status" in payload && payload.payment_status === "paid_escrow") {
        window.location.assign(`/checkout/return?reference=${encodeURIComponent(payload.payment_reference)}`);
      } else {
        throw new Error("The payment service did not return a secure payment link.");
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Checkout could not be completed.");
    } finally {
      setSubmitting(false);
    }
  }

  function applySavedAddress(address: BuyerAddress) {
    setSelectedAddressId(address.id);
    setDropoffAddress(address.street_address);
    setDropoffLandmark(address.landmark_notes ?? "");
    setHandoverPreference(address.handover_preference);
    if (address.latitude !== null && address.longitude !== null) {
      setDropoff({ latitude: address.latitude, longitude: address.longitude });
      setLatitudeInput(String(address.latitude));
      setLongitudeInput(String(address.longitude));
    } else {
      setDropoff(null);
      setLatitudeInput("");
      setLongitudeInput("");
    }
  }

  function updateCoordinate(axis: "latitude" | "longitude", value: string) {
    setSelectedAddressId("");
    setAddressMessage("");
    if (axis === "latitude") setLatitudeInput(value);
    else setLongitudeInput(value);
    const nextLatitude = axis === "latitude" ? value : latitudeInput;
    const nextLongitude = axis === "longitude" ? value : longitudeInput;
    if (!nextLatitude.trim() || !nextLongitude.trim()) {
      setDropoff(null);
      return;
    }
    const latitude = Number(nextLatitude);
    const longitude = Number(nextLongitude);
    if (Number.isFinite(latitude) && latitude >= -90 && latitude <= 90
      && Number.isFinite(longitude) && longitude >= -180 && longitude <= 180) {
      setDropoff({ latitude, longitude });
    } else {
      setDropoff(null);
    }
  }

  function useDeviceLocation() {
    if (!navigator.geolocation) {
      setError("This device does not provide location access. Enter the map coordinates manually.");
      return;
    }
    setError("");
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      setDropoff({ latitude: coords.latitude, longitude: coords.longitude });
      setLatitudeInput(coords.latitude.toFixed(6));
      setLongitudeInput(coords.longitude.toFixed(6));
      setSelectedAddressId("");
    }, () => {
      setError("Location access was unavailable. Allow location access or enter the recipient's map coordinates.");
    }, { timeout: 10000, maximumAge: 60000, enableHighAccuracy: true });
  }

  async function saveDeliveryAddress() {
    if (!dropoffAddress.trim() && !dropoffLandmark.trim()) {
      setError("Enter an address or landmark before saving it.");
      return;
    }
    setSavingAddress(true);
    setError("");
    setAddressMessage("");
    try {
      const response = await fetch("/api/account/addresses", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          label: addressLabel.trim() || "Delivery",
          province: null,
          district: null,
          streetAddress: dropoffAddress.trim() || dropoffLandmark.trim(),
          landmarkNotes: dropoffLandmark.trim() || null,
          latitude: dropoff?.latitude ?? null,
          longitude: dropoff?.longitude ?? null,
          handoverPreference,
          isDefault: saveAsAddress,
        }),
      });
      if (!response.ok) throw new Error(response.status === 401
        ? "Sign in to save this address to your account."
        : "Delivery address could not be saved.");
      const payload: unknown = await response.json();
      if (!payload || typeof payload !== "object" || !("id" in payload) || typeof payload.id !== "string") {
        throw new Error("The saved address response was invalid.");
      }
      const address: BuyerAddress = {
        id: payload.id,
        label: addressLabel.trim() || "Delivery",
        province: null,
        district: null,
        street_address: dropoffAddress.trim() || dropoffLandmark.trim(),
        landmark_notes: dropoffLandmark.trim() || null,
        latitude: dropoff?.latitude ?? null,
        longitude: dropoff?.longitude ?? null,
        handover_preference: handoverPreference,
        is_default: saveAsAddress,
      };
      setSavedAddresses((current) => [...current, address]);
      setSelectedAddressId(address.id);
      setSaveAsAddress(false);
      setAddressMessage("Delivery address saved to your buyer account.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Delivery address could not be saved.");
    } finally {
      setSavingAddress(false);
    }
  }

  return <>
    <header style={{ display: "flex", justifyContent: "space-between", marginBottom: 24 }}>
      <Link href="/">← {t("checkout.continueShopping")}</Link>
      <h1 style={{ margin: 0 }}>{t("checkout.title")}</h1>
    </header>
    <div style={{ display: "grid", gap: 20, maxWidth: 720, margin: "0 auto" }}>
      <CartSummary />
      <section className="card" style={{ padding: 20 }}>
        <h2>{t("checkout.deliveryQuote")}</h2>
        <fieldset className="checkout-dropoff" aria-label="Delivery destination">
          <legend>Delivery destination</legend>
          <label className="checkout-recipient-toggle">
            <input type="checkbox" checked={buyingForSomeoneElse} onChange={(event) => {
              const next = event.target.checked;
              setBuyingForSomeoneElse(next);
              setAddressMessage("");
              setSelectedAddressId("");
              setDropoff(null);
              setLatitudeInput("");
              setLongitudeInput("");
              setDropoffAddress("");
              setDropoffLandmark("");
              setRecipientName("");
              setRecipientPhone("");
              if (!next) {
                const defaultAddress = savedAddresses.find((address) => address.is_default) ?? savedAddresses[0];
                if (defaultAddress) applySavedAddress(defaultAddress);
              }
            }} />
            <span>I'm buying for someone else</span>
          </label>
          {buyingForSomeoneElse && <div className="checkout-recipient-details">
            <label>Recipient full name<input autoComplete="name" value={recipientName} maxLength={120}
              onChange={(event) => setRecipientName(event.target.value)} required /></label>
            <label>Recipient phone number<input type="tel" autoComplete="tel" value={recipientPhone} maxLength={25}
              placeholder="+27 71 234 5678" onChange={(event) => setRecipientPhone(event.target.value)} required /></label>
            <p>The delivery pin and address below are for the recipient, not the buyer's saved location.</p>
          </div>}
          {!buyingForSomeoneElse && <label className="checkout-saved-address">
            <span>Use an address saved to your buyer account</span>
            <select value={selectedAddressId} disabled={addressLoading} onChange={(event) => {
              const address = savedAddresses.find((item) => item.id === event.target.value);
              if (address) applySavedAddress(address);
              else setSelectedAddressId("");
            }}>
              <option value="">{addressLoading ? "Loading saved addresses…" : "Enter another delivery destination"}</option>
              {savedAddresses.map((address) => <option value={address.id} key={address.id}>
                {address.label}{address.is_default ? " · Default" : ""} — {address.street_address}
              </option>)}
            </select>
          </label>}
          <div className="checkout-address-fields">
            <label>Street address (if available)<input value={dropoffAddress} maxLength={500}
              placeholder="Street, number, settlement" onChange={(event) => {
                setDropoffAddress(event.target.value);
                setSelectedAddressId("");
                setAddressMessage("");
              }} /></label>
            <label>Area, landmark or directions<input value={dropoffLandmark} maxLength={1000}
              placeholder="e.g. near the clinic, red gate, opposite the school"
              onChange={(event) => {
                setDropoffLandmark(event.target.value);
                setSelectedAddressId("");
                setAddressMessage("");
              }} /></label>
          </div>
          <div className="checkout-map-location">
            <div><strong>Delivery map pin</strong><span>Set the destination from the device location or enter map coordinates. Update this for the recipient when buying for someone else.</span></div>
            <button type="button" onClick={useDeviceLocation}>Use this device's location</button>
          </div>
          <div className="checkout-coordinate-fields">
            <label>Latitude<input type="number" min="-90" max="90" step="0.000001" value={latitudeInput}
              onChange={(event) => updateCoordinate("latitude", event.target.value)} placeholder="-24.760300" /></label>
            <label>Longitude<input type="number" min="-180" max="180" step="0.000001" value={longitudeInput}
              onChange={(event) => updateCoordinate("longitude", event.target.value)} placeholder="29.869700" /></label>
          </div>
          <p className="checkout-location-state" role="status">{dropoff
            ? `Map pin set to ${dropoff.latitude.toFixed(6)}, ${dropoff.longitude.toFixed(6)}.`
            : "Set a delivery map pin before requesting a route quote."}</p>
          {!buyingForSomeoneElse && <div className="checkout-save-address">
            <label><input type="checkbox" checked={saveAsAddress} onChange={(event) => setSaveAsAddress(event.target.checked)} />
              <span>Save as my default buyer address</span></label>
            <input aria-label="Saved address label" value={addressLabel} maxLength={80}
              onChange={(event) => setAddressLabel(event.target.value)} />
            <button type="button" disabled={savingAddress} onClick={() => void saveDeliveryAddress()}>
              {savingAddress ? "Saving…" : "Save address to my account"}
            </button>
          </div>}
          {addressMessage && <p className="checkout-location-state" role="status">{addressMessage}</p>}
        </fieldset>
        {containsAlcohol && <label className="checkout-age-gate">
          <input type="checkbox" checked={ageVerified} onChange={(event) => setAgeVerified(event.target.checked)} />
          <span>{t("checkout.ageGate")}</span>
        </label>}
        {returnableItems.length > 0 && <fieldset className="checkout-reverse-trip">
          <legend>{t("checkout.returnable")}</legend>
          <label className="checkout-reverse-toggle">
            <input type="checkbox" checked={reverseTrip} onChange={(event) => setReverseTrip(event.target.checked)} />
            <span>{t("checkout.returnableToggle")}</span>
          </label>
          {reverseTrip && <>
            <p>{t("checkout.returnableFee")}</p>
            <label>{t("checkout.collectionCount")}
              <input type="number" min="1" max="999" step="1" value={collectionCount} onChange={(event) => setCollectionCount(event.target.value)} required />
            </label>
            <label>{t("checkout.collectionNotes")}
              <textarea maxLength={1000} value={collectionNotes} onChange={(event) => setCollectionNotes(event.target.value)} placeholder={t("checkout.collectionNotesPlaceholder")} required />
            </label>
          </>}
        </fieldset>}
        <h3>{t("checkout.instructions")}</h3>
        {items.map((item) => <fieldset key={item.catalogItemId} style={{ border: "1px solid #18181B", borderRadius: 10, padding: 12, margin: "10px 0" }}>
          <legend>{item.name}</legend>
          <label htmlFor={`checkout-note-${item.catalogItemId}`}>Kitchen / packing note</label>
          <input
            id={`checkout-note-${item.catalogItemId}`}
            maxLength={500}
            value={itemNotes[item.catalogItemId] ?? ""}
            onChange={(event) => setItemNotes((current) => ({ ...current, [item.catalogItemId]: event.target.value }))}
            style={{ display: "block", width: "100%", padding: 10, margin: "6px 0 12px", borderRadius: 8 }}
          />
          <label htmlFor={`substitution-${item.catalogItemId}`}>If unavailable</label>
          <select
            id={`substitution-${item.catalogItemId}`}
            value={substitutionRules[item.catalogItemId] ?? "contact_first"}
            onChange={(event) => {
              const value = event.target.value;
              if (value === "contact_first" || value === "closest_match" || value === "auto_refund") {
                setSubstitutionRules((current) => ({ ...current, [item.catalogItemId]: value }));
              }
            }}
            style={{ display: "block", width: "100%", minHeight: 42, padding: 8, marginTop: 6, borderRadius: 8 }}
          >
            <option value="contact_first">Contact me first</option>
            <option value="closest_match">Choose the closest match</option>
            <option value="auto_refund">Refund the item</option>
          </select>
        </fieldset>)}
        <label htmlFor="handover-preference">Handover preference</label>
        <select
          id="handover-preference"
          value={handoverPreference}
          onChange={(event) => {
            const value = event.target.value;
            if (value === "direct" || value === "gate" || value === "security") setHandoverPreference(value);
          }}
          style={{ display: "block", width: "100%", minHeight: 44, padding: 10, margin: "8px 0 12px", borderRadius: 8 }}
        >
          <option value="direct">Direct handover</option>
          <option value="gate">At the gate</option>
          <option value="security">Leave with security</option>
        </select>
        <label htmlFor="vehicle-class">{t("checkout.vehicle")}</label>
        <select
          id="vehicle-class"
          value={vehicleClass}
          onChange={(event) => setVehicleClass(event.target.value as typeof vehicleClass)}
          style={{ display: "block", width: "100%", minHeight: 44, padding: 10, margin: "8px 0 12px", borderRadius: 8 }}
        >
          <option value="walker">Walker · {money(LIVE_VEHICLE_BASE_FEES_MINOR.walker)} base · R{(DISTANCE_FEE_MINOR_PER_KM / 100).toFixed(2)}/km · {money(EXTRA_STORE_FEES_MINOR.walker)}/additional store</option>
          <option value="bicycle">Bicycle · {money(LIVE_VEHICLE_BASE_FEES_MINOR.bicycle)} base · R{(DISTANCE_FEE_MINOR_PER_KM / 100).toFixed(2)}/km · {money(EXTRA_STORE_FEES_MINOR.bicycle)}/additional store</option>
          <option value="e_bike">E-bike · {money(LIVE_VEHICLE_BASE_FEES_MINOR.e_bike)} base · R{(DISTANCE_FEE_MINOR_PER_KM / 100).toFixed(2)}/km · {money(EXTRA_STORE_FEES_MINOR.e_bike)}/additional store</option>
          <option value="motorbike">Motorbike · {money(LIVE_VEHICLE_BASE_FEES_MINOR.motorbike)} base · R{(DISTANCE_FEE_MINOR_PER_KM / 100).toFixed(2)}/km · {money(EXTRA_STORE_FEES_MINOR.motorbike)}/additional store</option>
          <option value="car">Car · {money(LIVE_VEHICLE_BASE_FEES_MINOR.car)} base · R{(DISTANCE_FEE_MINOR_PER_KM / 100).toFixed(2)}/km · {money(EXTRA_STORE_FEES_MINOR.car)}/additional store</option>
          <option value="bakkie">Bakkie · {money(LIVE_VEHICLE_BASE_FEES_MINOR.bakkie)} base · R{(DISTANCE_FEE_MINOR_PER_KM / 100).toFixed(2)}/km · {money(EXTRA_STORE_FEES_MINOR.bakkie)}/additional store</option>
          <option value="truck">Truck · {money(LIVE_VEHICLE_BASE_FEES_MINOR.truck)} base · R{(DISTANCE_FEE_MINOR_PER_KM / 100).toFixed(2)}/km · {money(EXTRA_STORE_FEES_MINOR.truck)}/additional store</option>
        </select>
        <label htmlFor="courier-option">Courier option</label>
        <select
          id="courier-option"
          value={courierOption}
          onChange={(event) => setCourierOption(event.target.value as typeof courierOption)}
          style={{ display: "block", width: "100%", minHeight: 44, padding: 10, margin: "8px 0 12px", borderRadius: 8 }}
        >
          <option value="standard_batch">Standard batch</option>
          <option value="priority_express">Priority express · {money(COURIER_SURCHARGES_MINOR.priority_express)} extra</option>
        </select>
        <label style={{ display: "flex", gap: 10, alignItems: "center", margin: "12px 0" }}>
          <input type="checkbox" checked={cutleryOptIn} onChange={(event) => setCutleryOptIn(event.target.checked)} />
          Include cutlery
        </label>
        <label htmlFor="tip">Driver tip (rand)</label>
        <input
          id="tip"
          type="number"
          min="0"
          max="1000"
          step="0.01"
          value={tipRand}
          onChange={(event) => setTipRand(event.target.value)}
          style={{ display: "block", width: "100%", padding: 12, margin: "8px 0 16px", border: "1px solid #18181B", borderRadius: 8 }}
        />
        {!online && <p style={{ color: "#B91C1C" }}>Offline Mode: connect to the network to finalize order pricing and checkout.</p>}
        {error && <p role="alert" style={{ color: "#B91C1C" }}>{error}</p>}
        <button
          type="button"
          disabled={!online || quoting || items.length === 0}
          onClick={requestQuote}
          style={{ width: "100%", padding: 14, border: 0, borderRadius: 10, background: online ? "var(--brand)" : "#18181B", color: "white", fontWeight: 700 }}
        >
          {quoting ? t("checkout.calculating") : t("checkout.getQuote")}
        </button>
      </section>
      {result && <section className="card" aria-live="polite" style={{ padding: 20 }}>
        <h2 style={{ marginTop: 0 }}>Your quote</h2>
        <p style={{ color: "var(--muted)" }}>
          {result.quote.vendor_count} pickup{result.quote.vendor_count === 1 ? "" : "s"} · {result.quote.volume_l} L · {result.quote.vehicle_class.replace("_", " ")} · {(result.quote.distance_m / 1000).toFixed(1)} km road route
        </p>
        <dl style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: "8px 16px" }}>
          <dt>In-store Base Subtotal{baseSubtotalMinor !== result.quote.items_total_minor ? " (price updated)" : ""}</dt>
          <dd style={{ margin: 0 }}>{money(result.quote.items_total_minor)}</dd>
          <dt>Shelf Markup</dt><dd style={{ margin: 0 }}>{money(result.quote.shelf_markup_minor)}</dd>
          <dt>Base Delivery (Stop 1)</dt><dd style={{ margin: 0 }}>{money(result.quote.base_fee_minor)}</dd>
          <dt>Multi-Stop Add-ons</dt><dd style={{ margin: 0 }}>{money(Math.max(0, result.quote.delivery_fee_minor - result.quote.base_fee_minor - result.quote.distance_fee_minor - result.quote.reverse_trip_fee_minor))}</dd>
          {result.quote.reverse_trip_fee_minor > 0 && <><dt>{t("checkout.returnable")}</dt><dd style={{ margin: 0 }}>{money(result.quote.reverse_trip_fee_minor)}</dd></>}
          <dt>{`Buyer Service Fee (${money(SMALL_BASKET_SERVICE_FEE_MINOR)} under ${money(MINIMUM_BASKET_MINOR)})`}</dt>
          <dd style={{ margin: 0 }}>{money(result.quote.checkout_fee_minor)}</dd>
          <dt style={{ fontWeight: 700, borderTop: "1px solid #18181B", paddingTop: 10 }}>Total</dt>
          <dd style={{ margin: 0, fontWeight: 700, borderTop: "1px solid #18181B", paddingTop: 10 }}>{money(result.quote.total_minor)}</dd>
        </dl>
        <p style={{ color: "var(--muted)", fontSize: 14 }}>
          Quote expires {new Date(result.expires_at).toLocaleTimeString("en-ZA", { hour: "2-digit", minute: "2-digit" })}. Prices and availability are checked again before an order is placed.
        </p>
        <label htmlFor="checkout-provider">{t("checkout.payment")}</label>
        <select
          id="checkout-provider"
          value={rail}
          onChange={(event) => {
            const value = event.target.value;
            if (value === "instant_eft" || value === "payshap" || value === "capitec_pay" || value === "card" || value === "wallet" || value === "bnpl" || value === "apple_pay" || value === "google_pay") setRail(value);
            if (value === "wallet") setUseWallet(true);
          }}
          style={{ width: "100%", minHeight: 44, padding: 10, margin: "8px 0 12px", border: "1px solid #18181B", borderRadius: 8 }}
        >
          <option value="instant_eft">iKhokha Instant EFT</option>
          <option value="card">iKhokha Card</option>
          <option value="apple_pay">Apple Pay</option>
          <option value="google_pay">Google Pay</option>
          <option value="payshap">PayShap via Ozow</option>
          <option value="capitec_pay">Capitec Pay via Ozow</option>
          <option value="wallet" disabled={walletBalanceMinor <= 0}>Get It Now Wallet</option>
          {bnplEnabled && Math.max(0, result.quote.total_minor - couponDiscountMinor) >= BNPL_MINIMUM_MINOR && <option value="bnpl">Buy Now, Pay Later</option>}
        </select>
        {(!bnplEnabled || Math.max(0, result.quote.total_minor - couponDiscountMinor) < BNPL_MINIMUM_MINOR) && (
          <p>Buy Now, Pay Later is available on checkout totals of {money(BNPL_MINIMUM_MINOR)} or more</p>
        )}
        <section aria-label="Coupon or voucher" style={{ display:"grid", gap:8, margin:"12px 0" }}>
          <label htmlFor="checkout-coupon">Coupon or voucher code</label>
          <div style={{ display:"grid", gridTemplateColumns:"minmax(0,1fr) auto", gap:8 }}>
            <input id="checkout-coupon" value={couponCode} maxLength={80}
              onChange={(event) => { setCouponCode(event.target.value.toUpperCase()); setCouponMessage(""); setCouponDiscountMinor(0); }}
              placeholder="Enter code" style={{ minHeight:44, padding:"10px 12px", border:"1px solid #D4D4D8", borderRadius:8 }} />
            <button type="button" disabled={couponLoading} onClick={() => void previewCoupon()}
              style={{ minHeight:44, border:0,borderRadius:8,background:"#18181B",color:"#FFFFFF",fontWeight:800,padding:"10px 12px" }}>
              {couponLoading ? "Checking…" : "Apply"}
            </button>
          </div>
          {couponMessage && <p role="status" style={{ margin:0 }}>{couponMessage}</p>}
          {couponDiscountMinor>0 && <strong>Discount: -{money(couponDiscountMinor)}</strong>}
        </section>
        <p>Get It Now Wallet: <strong>{money(walletBalanceMinor)}</strong></p>
        <label style={{ display: "flex", gap: 10, alignItems: "center", margin: "12px 0" }}>
          <input
            type="checkbox"
            checked={useWallet}
            onChange={(event) => setUseWallet(event.target.checked)}
            disabled={walletBalanceMinor <= 0}
          />
          Apply wallet balance{walletBalanceMinor > 0
            ? ` (up to ${money(Math.min(walletBalanceMinor, Math.max(0, result.quote.total_minor - couponDiscountMinor)))})`
            : ""}
        </label>
        <button
          type="button"
          disabled={!online || submitting || (rail === "bnpl" && Math.max(0, result.quote.total_minor - couponDiscountMinor) < 10000)}
          onClick={() => void submitCheckout()}
          style={{ width: "100%", minHeight: 48, border: 0, borderRadius: 8, background: "#B91C1C", color: "#FFFFFF", fontWeight: 800 }}
        >
          {submitting ? "Creating secure payment…" : `${t("checkout.confirmPay")} ${money(Math.max(0, result.quote.total_minor - couponDiscountMinor) - (useWallet ? Math.min(walletBalanceMinor, Math.max(0, result.quote.total_minor - couponDiscountMinor)) : 0))}`}
        </button>
      </section>}
    </div>
  </>;
}

function isBuyerAddress(value: unknown): value is BuyerAddress {
  if (!value || typeof value !== "object") return false;
  const address = value as Partial<BuyerAddress>;
  return typeof address.id === "string"
    && typeof address.label === "string"
    && typeof address.street_address === "string"
    && (address.province === null || typeof address.province === "string")
    && (address.district === null || typeof address.district === "string")
    && (address.landmark_notes === null || typeof address.landmark_notes === "string")
    && (address.latitude === null || typeof address.latitude === "number")
    && (address.longitude === null || typeof address.longitude === "number")
    && (address.handover_preference === "direct" || address.handover_preference === "gate" || address.handover_preference === "security")
    && typeof address.is_default === "boolean";
}

function isValidRecipientPhone(value: string): boolean {
  const digits = value.replace(/\D/g, "");
  return /^[+()\d\s-]+$/.test(value) && digits.length >= 9 && digits.length <= 15;
}

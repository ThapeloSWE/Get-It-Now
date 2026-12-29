"use client";

import { useEffect, useRef, useState } from "react";
import { OrderChatDrawer } from "../chat/OrderChatDrawer";
import { useLocale } from "../LocaleProvider";

interface DriverProfile {
  vehicle_class: string;
  max_volume_l: number;
  is_verified: boolean;
  is_online: boolean;
  duty_status: "online" | "break" | "offline";
  preferred_zones: string[];
  heading_home_lat: number | null;
  heading_home_lng: number | null;
  active_vehicle_class: string;
  max_batch_orders: number;
  auto_accept_min_minor: number | null;
  low_data_mode: boolean;
  battery_saver_gps: boolean;
  thermal_bag_verified: boolean;
  verified_courier_badge: boolean;
  license_expires_at: string | null;
  disc_expires_at: string | null;
}
interface DispatchOffer { id: string; order_id: string; expires_at: string }
interface DeliveryOrder {
  id: string;
  status: string;
  created_at: string;
  is_reverse_trip: boolean;
  buyer_collection_status: "pending_collection" | "collected" | "delivered_to_store" | "completed";
  collection_stores_remaining: number;
  collection_notes: string | null;
  contains_alcohol: boolean;
}
interface DriverVehicle {
  id: string;
  vehicle_class: string;
  make_model: string | null;
  registration_plate: string | null;
  disc_expires_at: string | null;
  insurance_verified: boolean;
  is_active: boolean;
}
interface DriverEarnings {
  ledger: Array<{ id: string; order_id: string | null; direction: string; amount_minor: number; entry_type: string; created_at: string }>;
  payoutRequests: Array<{
    id: string;
    amount_minor: number;
    gross_requested_minor: number;
    processing_fee_minor: number;
    net_disbursed_minor: number;
    payout_speed: string;
    status: string;
    created_at: string;
  }>;
  earnedMinor: number;
  requestedMinor: number;
  availableMinor: number;
  bankDetails: Partial<DriverBankDetails>;
}
interface DriverBankDetails {
  bankName: string;
  accountHolder: string;
  accountNumber: string;
  branchCode: string;
  accountType: "cheque" | "savings" | "transmission";
}
type DriverTab = "run" | "dispatch" | "earnings" | "vehicle" | "settings";

const tabs: Array<{ id: DriverTab; label: string }> = [
  { id: "run", label: "Active run" },
  { id: "dispatch", label: "Dispatch & zones" },
  { id: "earnings", label: "Earnings" },
  { id: "vehicle", label: "Vehicle & docs" },
  { id: "settings", label: "Settings & safety" },
];

export function DriverDashboard({ profile, offers, orders, whatsappConsent }: {
  profile: DriverProfile;
  offers: DispatchOffer[];
  orders: DeliveryOrder[];
  whatsappConsent: boolean;
}) {
  const { t } = useLocale();
  const [activeTab, setActiveTab] = useState<DriverTab>("run");
  const [pendingId, setPendingId] = useState("");
  const [message, setMessage] = useState("");
  const [routeLoadingOrderId, setRouteLoadingOrderId] = useState<string | null>(null);
  const [pinByOrder, setPinByOrder] = useState<Record<string, string>>({});
  const [noShowStartedAt, setNoShowStartedAt] = useState<Record<string, number>>({});
  const [clock, setClock] = useState(Date.now());
  const [offlineQueue, setOfflineQueue] = useState<string[]>([]);
  const [vehicles, setVehicles] = useState<DriverVehicle[]>([]);
  const [earnings, setEarnings] = useState<DriverEarnings | null>(null);
  const [cashoutAmountRand, setCashoutAmountRand] = useState("");
  const [cashoutSpeed, setCashoutSpeed] = useState<
    "nedbank_eft_batch" | "interbank_eft_batch" | "instant_payshap_rtc" | "instant_ozow_stitch" | "restock_float_credit"
  >("nedbank_eft_batch");
  const [chimeEnabled, setChimeEnabled] = useState(false);
  const [incidentNotes, setIncidentNotes] = useState("");
  const [incidentOrderId, setIncidentOrderId] = useState("");
  const [headingHomeLat, setHeadingHomeLat] = useState(profile.heading_home_lat?.toString() ?? "");
  const [headingHomeLng, setHeadingHomeLng] = useState(profile.heading_home_lng?.toString() ?? "");
  const [activeOffers, setActiveOffers] = useState(offers);
  const [activeOrders, setActiveOrders] = useState(orders);
  const audioContext = useRef<AudioContext | null>(null);
  const knownOfferIds = useRef(new Set(offers.map((offer) => offer.id)));
  const [bankDetails, setBankDetails] = useState<DriverBankDetails>({
    bankName: "", accountHolder: "", accountNumber: "", branchCode: "", accountType: "cheque",
  });

  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    try {
      const stored: unknown = JSON.parse(localStorage.getItem("get-it-driver-offline-handoffs") ?? "[]");
      if (Array.isArray(stored)) setOfflineQueue(stored.filter((id): id is string => typeof id === "string"));
      setChimeEnabled(localStorage.getItem("get-it-driver-alert-chime") === "on");
    } catch {
      setMessage("Local driver settings could not be loaded.");
    }
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (activeTab !== "run") return;
    let active = true;
    const refreshDispatch = async () => {
      try {
        const response = await fetch("/api/driver/dispatch-offers");
        if (!response.ok) throw new Error("Live dispatch updates could not be loaded.");
        const payload = await response.json() as { offers: DispatchOffer[]; orders: DeliveryOrder[] };
        if (!active) return;
        const newOffers = payload.offers.filter((offer) => !knownOfferIds.current.has(offer.id));
        payload.offers.forEach((offer) => knownOfferIds.current.add(offer.id));
        setActiveOffers(payload.offers);
        setActiveOrders(payload.orders);
        if (chimeEnabled && newOffers.length) {
          const context = audioContext.current;
          if (context?.state === "running") {
            const oscillator = context.createOscillator();
            const gain = context.createGain();
            oscillator.frequency.value = 880;
            gain.gain.setValueAtTime(0.08, context.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.35);
            oscillator.connect(gain);
            gain.connect(context.destination);
            oscillator.start();
            oscillator.stop(context.currentTime + 0.35);
          }
        }
      } catch (reason) {
        if (active) setMessage(reason instanceof Error ? reason.message : "Live dispatch updates could not be loaded.");
      }
    };
    void refreshDispatch();
    const timer = window.setInterval(() => void refreshDispatch(), 15000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [activeTab, chimeEnabled]);

  useEffect(() => {
    let active = true;
    if (activeTab === "earnings") {
      void fetch("/api/driver/payouts").then(async (response) => {
        if (!response.ok) throw new Error("Driver earnings could not be loaded.");
        const payload = await response.json() as DriverEarnings;
        if (active) {
          setEarnings(payload);
          setBankDetails({
            bankName: payload.bankDetails.bankName ?? "",
            accountHolder: payload.bankDetails.accountHolder ?? "",
            accountNumber: payload.bankDetails.accountNumber ?? "",
            branchCode: payload.bankDetails.branchCode ?? "",
            accountType: payload.bankDetails.accountType ?? "cheque",
          });
        }
      }).catch((reason: unknown) => {
        if (active) setMessage(reason instanceof Error ? reason.message : "Driver earnings could not be loaded.");
      });
    }
    if (activeTab === "vehicle") {
      void fetch("/api/driver/vehicles").then(async (response) => {
        if (!response.ok) throw new Error("Driver vehicles could not be loaded.");
        const payload = await response.json() as { vehicles: DriverVehicle[] };
        if (active) setVehicles(payload.vehicles);
      }).catch((reason: unknown) => {
        if (active) setMessage(reason instanceof Error ? reason.message : "Driver vehicles could not be loaded.");
      });
    }
    return () => { active = false; };
  }, [activeTab]);

  async function saveSettings(values: Record<string, unknown>) {
    setMessage("");
    try {
      const response = await fetch("/api/driver/settings", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(values),
      });
      if (!response.ok) throw new Error("Driver settings could not be saved.");
      window.location.reload();
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Driver settings could not be saved.");
    }
  }

  async function saveBankDetails(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const details: DriverBankDetails = {
      bankName: String(form.get("bankName")),
      accountHolder: String(form.get("accountHolder")),
      accountNumber: String(form.get("accountNumber")),
      branchCode: String(form.get("branchCode")),
      accountType: String(form.get("accountType")) as DriverBankDetails["accountType"],
    };
    try {
      const response = await fetch("/api/driver/payouts", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(details),
      });
      if (!response.ok) throw new Error("Payout bank details could not be saved.");
      setBankDetails(details);
      setMessage("Payout bank details saved.");
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Payout bank details could not be saved.");
    }
  }

  async function requestCashout() {
    const amount = Number(cashoutAmountRand);
    if (!Number.isFinite(amount) || amount < 50) {
      setMessage("Enter at least R50.00 gross.");
      return;
    }
    try {
      const response = await fetch("/api/driver/payouts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ amountMinor: Math.round(amount * 100), payoutSpeed: cashoutSpeed }),
      });
      const payload = await response.json() as { payoutRequest?: { gross_requested_minor: number; processing_fee_minor: number; net_disbursed_minor: number }; error?: string };
      if (!response.ok || !payload.payoutRequest) throw new Error(payload.error ?? "Cashout request could not be submitted.");
      setCashoutAmountRand("");
      setMessage(`Gross R${(payload.payoutRequest.gross_requested_minor / 100).toFixed(2)} − fee R${(payload.payoutRequest.processing_fee_minor / 100).toFixed(2)} = net R${(payload.payoutRequest.net_disbursed_minor / 100).toFixed(2)}. Request submitted.`);
      const refreshed = await fetch("/api/driver/payouts");
      if (!refreshed.ok) throw new Error("Cashout was submitted, but the earnings ledger could not be refreshed.");
      setEarnings(await refreshed.json() as DriverEarnings);
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Cashout request could not be submitted.");
    }
  }

  async function addVehicle(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    try {
      const response = await fetch("/api/driver/vehicles", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          vehicleClass: form.get("vehicleClass"),
          makeModel: String(form.get("makeModel") ?? "").trim() || null,
          registrationPlate: String(form.get("registrationPlate") ?? "").trim() || null,
          discExpiresAt: String(form.get("discExpiresAt") ?? "").trim() || null,
        }),
      });
      const payload = await response.json() as { vehicle?: DriverVehicle };
      if (!response.ok || !payload.vehicle) throw new Error("Vehicle could not be saved.");
      setVehicles((current) => [payload.vehicle!, ...current]);
      formElement.reset();
      setMessage("Vehicle saved and submitted for verification.");
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Vehicle could not be saved.");
    }
  }

  async function activateVehicle(vehicle: DriverVehicle) {
    const response = await fetch("/api/driver/vehicles", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: vehicle.id, isActive: true }),
    });
    if (!response.ok) {
      setMessage(response.status === 409
        ? "This vehicle needs operations verification before activation."
        : "Vehicle could not be activated.");
      return;
    }
    setVehicles((current) => current.map((entry) => ({ ...entry, is_active: entry.id === vehicle.id })));
    window.location.reload();
  }

  async function reportIncident(incidentType: "no_show" | "store_closed" | "sos_emergency" | "rating_appeal", orderId?: string) {
    const linkedOrderId = orderId ?? (incidentOrderId || undefined);
    if (incidentType !== "sos_emergency" && !linkedOrderId) {
      setMessage("Select an active delivery before submitting this incident.");
      return;
    }
    try {
      const response = await fetch("/api/driver/incidents", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          incidentType,
          ...(linkedOrderId && { orderId: linkedOrderId }),
          notes: incidentNotes.trim() || null,
        }),
      });
      if (!response.ok) throw new Error("Incident report could not be submitted.");
      setIncidentNotes("");
      setMessage(incidentType === "sos_emergency" ? "Safety alert sent to operations." : "Incident report submitted.");
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Incident report could not be submitted.");
    }
  }

  async function sendOffer(offerId: string, decision: "accept" | "decline") {
    setPendingId(offerId);
    setMessage("");
    try {
      const response = await fetch("/api/driver/dispatch-response", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ offerId, decision }),
      });
      if (!response.ok) throw new Error("Dispatch response could not be saved.");
      window.location.reload();
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Dispatch response failed.");
    } finally {
      setPendingId("");
    }
  }

  async function setAvailability(dutyStatus: "online" | "break" | "offline") {
    setMessage("");
    try {
      const payload: { isOnline?: boolean; dutyStatus?: "break" | "offline"; latitude?: number; longitude?: number } =
        dutyStatus === "online"
          ? await new Promise<GeolocationPosition>((resolve, reject) =>
            navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 10000 }))
            .then((position) => ({
              isOnline: true,
              latitude: position.coords.latitude,
              longitude: position.coords.longitude,
            }))
          : { dutyStatus };
      const response = await fetch("/api/driver/availability", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) throw new Error("Only verified drivers can change availability.");
      window.location.reload();
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Could not update driver availability.");
    }
  }

  async function startOrder(orderId: string) {
    const response = await fetch(`/api/orders/${orderId}/start`, { method: "POST" });
    if (!response.ok) { setMessage("Delivery could not be started."); return; }
    window.location.reload();
  }

  async function advanceCollection(orderId: string, leg: "collect_from_buyer" | "deliver_to_store") {
    setMessage("");
    try {
      const position = await new Promise<GeolocationPosition>((resolve, reject) =>
        navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 10000 }));
      const response = await fetch(`/api/orders/${orderId}/collection`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          leg,
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
        }),
      });
      const payload = await response.json() as {
        status?: DeliveryOrder["buyer_collection_status"];
        remainingStoreCount?: number;
        error?: string;
      };
      if (!response.ok || !payload.status) {
        throw new Error(payload.error ?? "Reverse-trip collection could not be confirmed.");
      }
      setActiveOrders((current) => current.map((order) => order.id === orderId
        ? {
          ...order,
          buyer_collection_status: payload.status ?? order.buyer_collection_status,
          collection_stores_remaining: payload.remainingStoreCount ?? order.collection_stores_remaining,
        }
        : order));
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Reverse-trip collection could not be confirmed.");
    }
  }

  async function openNextRoute(orderId: string) {
    setMessage("");
    const mapWindow = window.open("about:blank", "_blank");
    if (!mapWindow) {
      setMessage("Allow pop-ups to open the next delivery route.");
      return;
    }
    mapWindow.opener = null;
    setRouteLoadingOrderId(orderId);
    try {
      const response = await fetch(`/api/orders/${orderId}/collection`);
      const target = await response.json() as {
        latitude?: number;
        longitude?: number;
        storeName?: string | null;
        error?: string;
      };
      if (!response.ok || typeof target.latitude !== "number" || typeof target.longitude !== "number") {
        throw new Error(target.error ?? "The next route is unavailable.");
      }
      const destination = target.storeName
        ? `${target.storeName} ${target.latitude},${target.longitude}`
        : `${target.latitude},${target.longitude}`;
      mapWindow.location.href = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}&travelmode=driving`;
    } catch (reason) {
      mapWindow.close();
      setMessage(reason instanceof Error ? reason.message : "The next route is unavailable.");
    } finally {
      setRouteLoadingOrderId(null);
    }
  }

  async function completeOrder(orderId: string) {
    setMessage("");
    try {
      const position = await new Promise<GeolocationPosition>((resolve, reject) =>
        navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 10000 }));
      const response = await fetch(`/api/orders/${orderId}/complete`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          pin: pinByOrder[orderId] ?? "",
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
        }),
      });
      if (!response.ok) {
        if (!navigator.onLine) {
          const queued = Array.from(new Set([...offlineQueue, orderId]));
          localStorage.setItem("get-it-driver-offline-handoffs", JSON.stringify(queued));
          setOfflineQueue(queued);
          throw new Error("Handoff queued. Re-enter the PIN when online; the PIN is never stored offline.");
        }
        throw new Error(response.status === 401 ? "PIN is incorrect." : "Handoff could not be verified.");
      }
      const remaining = offlineQueue.filter((queuedId) => queuedId !== orderId);
      localStorage.setItem("get-it-driver-offline-handoffs", JSON.stringify(remaining));
      setOfflineQueue(remaining);
      window.location.reload();
    } catch (reason) {
      if (!navigator.onLine && !offlineQueue.includes(orderId)) {
        const queued = [...offlineQueue, orderId];
        localStorage.setItem("get-it-driver-offline-handoffs", JSON.stringify(queued));
        setOfflineQueue(queued);
        setMessage("Handoff queued. Re-enter the PIN when online; the PIN is never stored offline.");
        return;
      }
      setMessage(reason instanceof Error ? reason.message : "Handoff verification failed.");
    }
  }

  const updatePin = (orderId: string, nextPin: string) =>
    setPinByOrder((current) => ({ ...current, [orderId]: nextPin.replace(/\D/g, "").slice(0, 4) }));

  return <div className="portal-grid driver-dashboard-grid">
    <nav className="portal-card driver-tabs" aria-label="Driver dashboard tabs">
      {tabs.map((tab) => <button key={tab.id} type="button" aria-pressed={activeTab === tab.id}
        onClick={() => setActiveTab(tab.id)}>{tab.label}</button>)}
    </nav>
    <section className="portal-card">
      <p className="admin-eyebrow">DRIVER STATUS</p>
      <h1>Dispatch dashboard</h1>
      <p>{profile.active_vehicle_class.replace("_", " ").toUpperCase()} · Capacity {profile.max_volume_l} L</p>
      <p>Verification: {profile.is_verified ? "Verified" : "Awaiting review"}</p>
      <p>Availability: {profile.duty_status === "break" ? "On break" : profile.is_online ? "Online" : "Offline"}</p>
      {!profile.is_verified && <p className="portal-notice">Your account must be verified by operations before dispatch offers can be received.</p>}
      {activeTab === "run" && <label>Duty status
        <select value={profile.duty_status} disabled={!profile.is_verified}
          onChange={(event) => void setAvailability(event.target.value as "online" | "break" | "offline")}>
          <option value="online">Online</option><option value="break">On break</option><option value="offline">Offline</option>
        </select>
      </label>}
      {activeTab === "run" && <button type="button" onClick={() => {
        if (window.confirm("Send an emergency safety alert to Get It Now operations?")) {
          void reportIncident("sos_emergency");
        }
      }}>Live Safety SOS</button>}
    </section>
    {message && <p className="portal-error" role="alert">{message}</p>}

    {activeTab === "run" && <>
      <section className="portal-card">
        <h2>Dispatch offers</h2>
        {activeOffers.length === 0 && <p className="portal-muted">No active offers.</p>}
        {activeOffers.map((offer) => <article className="portal-row" key={offer.id}>
          <div><strong>Order {offer.order_id.slice(0, 8)}</strong><p>Offer expires {new Date(offer.expires_at).toLocaleTimeString()}</p></div>
          <div className="portal-row-actions">
            <button disabled={pendingId === offer.id} onClick={() => void sendOffer(offer.id, "accept")}>Accept</button>
            <button disabled={pendingId === offer.id} onClick={() => void sendOffer(offer.id, "decline")}>Decline</button>
          </div>
        </article>)}
      </section>
      <section className="portal-card">
        <h2>Active deliveries</h2>
        {activeOrders.length === 0 && <p className="portal-muted">No assigned deliveries.</p>}
        {activeOrders.map((order) => <article className="portal-order" key={order.id}>
          <strong>Order {order.id.slice(0, 8)} · {localizedStatus(order.status, t)}</strong>
          {order.is_reverse_trip && <div className="reverse-trip-driver-card">
            <strong>{t("checkout.reverseBadge")}</strong>
            {order.collection_notes && <p>{order.collection_notes}</p>}
            <ol aria-label="Reverse-trip collection progress">
              <li aria-current={order.buyer_collection_status === "pending_collection" ? "step" : undefined}>{t("driver.legBuyer")}</li>
              <li aria-current={order.buyer_collection_status === "collected" ? "step" : undefined}>{t("driver.legStore")}</li>
              <li aria-current={order.buyer_collection_status === "delivered_to_store" ? "step" : undefined}>{t("driver.legHandoff")}</li>
            </ol>
            {order.buyer_collection_status === "collected" && order.collection_stores_remaining > 0
              && <p>{t("driver.storesRemaining").replace("{count}", String(order.collection_stores_remaining))}</p>}
          </div>}
          {order.contains_alcohol && <p className="driver-age-alert" role="alert">{t("driver.idCheck")}</p>}
          {order.is_reverse_trip && ["assigned", "in_progress"].includes(order.status)
            && <button className="portal-secondary" disabled={routeLoadingOrderId === order.id}
              onClick={() => void openNextRoute(order.id)}>
              {routeLoadingOrderId === order.id ? t("driver.routeLoading") : t("driver.routeNext")}
            </button>}
          <OrderChatDrawer orderId={order.id} channels={["buyer_driver", "vendor_driver"]}
            whatsappConsent={whatsappConsent} />
          {order.status === "assigned" && <button className="portal-primary" onClick={() => void startOrder(order.id)}>Start delivery</button>}
          {order.status === "in_progress" && order.is_reverse_trip && order.buyer_collection_status === "pending_collection"
            && <button className="portal-primary" onClick={() => void advanceCollection(order.id, "collect_from_buyer")}>{t("driver.collect")}</button>}
          {order.status === "in_progress" && order.is_reverse_trip && order.buyer_collection_status === "collected"
            && <button className="portal-primary" onClick={() => void advanceCollection(order.id, "deliver_to_store")}>{t("driver.deliverToStore")}</button>}
          {order.status === "in_progress" && (!order.is_reverse_trip || order.buyer_collection_status === "delivered_to_store") && <div className="portal-form">
            {order.is_reverse_trip && <strong>LEG 3 · Return to buyer</strong>}
            <p>{t("driver.pinWarning")}</p>
            <label htmlFor={`handoff-${order.id}`}>{t("driver.pinLabel")}</label>
            <input id={`handoff-${order.id}`} inputMode="numeric" maxLength={4} pattern="[0-9]{4}" autoComplete="one-time-code"
              value={pinByOrder[order.id] ?? ""} onChange={(event) => updatePin(order.id, event.target.value)} />
            <div className="driver-pin-pad" aria-label="Handoff PIN keypad">
              {[1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map((digit) => <button key={digit} type="button"
                onClick={() => updatePin(order.id, `${pinByOrder[order.id] ?? ""}${digit}`)}>{digit}</button>)}
              <button type="button" onClick={() => updatePin(order.id, (pinByOrder[order.id] ?? "").slice(0, -1))}>Delete</button>
            </div>
            <button className="portal-primary" onClick={() => void completeOrder(order.id)}>{t("driver.verifyPin")}</button>
            {noShowStartedAt[order.id] === undefined
              ? <button type="button" onClick={() => setNoShowStartedAt((current) => ({ ...current, [order.id]: Date.now() }))}>Start 5-minute no-show timer</button>
              : <>
                <p role="timer">No-show countdown: {Math.max(0, Math.ceil((300000 - (clock - (noShowStartedAt[order.id] ?? clock))) / 1000))} seconds</p>
                {clock - (noShowStartedAt[order.id] ?? clock) >= 300000 && <button type="button" onClick={() => void reportIncident("no_show", order.id)}>Report customer no-show</button>}
              </>}
          </div>}
        </article>)}
      </section>
    </>}

    {activeTab === "dispatch" && <section className="portal-card portal-form">
      <h2>Dispatch &amp; zones</h2>
      <label>Active vehicle
        <select value={profile.active_vehicle_class} onChange={(event) => void saveSettings({ activeVehicleClass: event.target.value })}>
          <option value="bicycle">Bicycle / e-bike</option>
          <option value="motorbike">Motorbike</option><option value="car">Car</option>
          <option value="bakkie">Bakkie / van</option><option value="truck">Truck</option>
        </select>
      </label>
      <label>Maximum batched orders
        <select value={profile.max_batch_orders} onChange={(event) => void saveSettings({ maxBatchOrders: Number(event.target.value) })}>
          <option value={1}>1</option><option value={2}>2</option><option value={3}>3</option>
        </select>
      </label>
      <label>Auto-accept minimum (rand)
        <input type="number" min="0" step="0.01" defaultValue={profile.auto_accept_min_minor === null ? "" : (profile.auto_accept_min_minor / 100).toFixed(2)}
          onBlur={(event) => void saveSettings({ autoAcceptMinMinor: event.target.value === "" ? null : Math.round(Number(event.target.value) * 100) })} />
      </label>
      <label>Preferred zones (comma separated)
        <input defaultValue={profile.preferred_zones.join(", ")} onBlur={(event) => void saveSettings({
          preferredZones: event.target.value.split(",").map((zone) => zone.trim()).filter(Boolean),
        })} />
      </label>
      <label>Heading-home latitude
        <input type="number" min="-90" max="90" step="any" value={headingHomeLat}
          onChange={(event) => setHeadingHomeLat(event.target.value)} />
      </label>
      <label>Heading-home longitude
        <input type="number" min="-180" max="180" step="any" value={headingHomeLng}
          onChange={(event) => setHeadingHomeLng(event.target.value)} />
      </label>
      <button type="button" onClick={() => {
        const latitude = Number(headingHomeLat);
        const longitude = Number(headingHomeLng);
        if (!headingHomeLat.trim() || !headingHomeLng.trim() || !Number.isFinite(latitude) || !Number.isFinite(longitude)) {
          setMessage("Enter both valid heading-home coordinates.");
          return;
        }
        void saveSettings({ headingHomeLat: latitude, headingHomeLng: longitude });
      }}>Save heading-home destination</button>
      <button type="button" onClick={() => {
        setHeadingHomeLat("");
        setHeadingHomeLng("");
        void saveSettings({ headingHomeLat: null, headingHomeLng: null });
      }}>Clear heading-home destination</button>
    </section>}

    {activeTab === "earnings" && <section className="portal-card portal-form">
      <h2>Earnings &amp; cashout</h2>
      {!earnings ? <p className="portal-muted">Loading verified earnings…</p> : <>
        <p>Available for cashout: <strong>R{(earnings.availableMinor / 100).toFixed(2)}</strong></p>
        <p>Shift earnings: R{(earnings.earnedMinor / 100).toFixed(2)} · Paid or reserved cashouts: R{(earnings.requestedMinor / 100).toFixed(2)}</p>
        <label>Cashout amount (rand)
          <input type="number" min="50" step="0.01" max={(earnings.availableMinor / 100).toFixed(2)}
            value={cashoutAmountRand} onChange={(event) => setCashoutAmountRand(event.target.value)} />
        </label>
        <label>Payout speed <select value={cashoutSpeed} onChange={(event) => {
          const value = event.target.value;
          if (["nedbank_eft_batch","interbank_eft_batch","instant_payshap_rtc","instant_ozow_stitch","restock_float_credit"].includes(value)) {
            setCashoutSpeed(value as typeof cashoutSpeed);
          }
        }}>
          <option value="nedbank_eft_batch">Nedbank EFT batch · R2.00</option>
          <option value="interbank_eft_batch">Inter-bank EFT · R4.50</option>
          <option value="instant_payshap_rtc">PayShap / RTC · R7.50</option>
          <option value="instant_ozow_stitch">Instant Ozow / Stitch · R13.50</option>
          <option value="restock_float_credit">Restock float credit · R0.00</option>
        </select></label>
        <button className="portal-primary" type="button" onClick={() => void requestCashout()}>Request cashout</button>
        <a href="/api/driver/payouts?format=csv">Download earnings CSV</a>
        <h3>Trip ledger</h3>
        {earnings.ledger.slice(0, 30).map((entry) => <article className="portal-row" key={entry.id}>
          <span>{new Date(entry.created_at).toLocaleString()} · {entry.entry_type}</span>
          <strong>{entry.direction === "credit" ? "+" : "−"}R{(Number(entry.amount_minor) / 100).toFixed(2)}</strong>
        </article>)}
        <h3>Verified payout account</h3>
        <form className="portal-form" onSubmit={(event) => void saveBankDetails(event)}>
          <label>Bank <input name="bankName" defaultValue={bankDetails.bankName} required maxLength={100} /></label>
          <label>Account holder <input name="accountHolder" defaultValue={bankDetails.accountHolder} required maxLength={160} /></label>
          <label>Account number <input name="accountNumber" defaultValue={bankDetails.accountNumber} required inputMode="numeric" pattern="[0-9]{6,20}" /></label>
          <label>Branch code <input name="branchCode" defaultValue={bankDetails.branchCode} required maxLength={12} /></label>
          <label>Account type <select name="accountType" defaultValue={bankDetails.accountType}>
            <option value="cheque">Cheque</option><option value="savings">Savings</option><option value="transmission">Transmission</option>
          </select></label>
          <button type="submit">Save payout account</button>
        </form>
        <h3>Cashout requests</h3>
        {earnings.payoutRequests.map((payout) => <p key={payout.id}>
          {new Date(payout.created_at).toLocaleDateString()} · Gross R{(Number(payout.gross_requested_minor ?? payout.amount_minor) / 100).toFixed(2)}
          {" − "}Fee R{(Number(payout.processing_fee_minor ?? 0) / 100).toFixed(2)}
          {" = "}Net R{(Number(payout.net_disbursed_minor ?? payout.amount_minor) / 100).toFixed(2)} · {payout.status}
        </p>)}
      </>}
    </section>}

    {activeTab === "vehicle" && <section className="portal-card portal-form">
      <h2>Vehicle &amp; documents</h2>
      <p>Active vehicle: {profile.active_vehicle_class.replace("_", " ")}</p>
      <p>License expiry: {profile.license_expires_at ?? "Not recorded"}</p>
      <p>License disc expiry: {profile.disc_expires_at ?? "Not recorded"}</p>
      <p>Thermal bag: {profile.thermal_bag_verified ? "Verified" : "Awaiting verification"}</p>
      <p>Verified courier: {profile.verified_courier_badge ? "Active" : "Not yet awarded"}</p>
      <h3>Vehicle garage</h3>
      {vehicles.map((vehicle) => <article className="portal-row" key={vehicle.id}>
        <div><strong>{vehicle.make_model || vehicle.vehicle_class.replace("_", " ")}</strong>
          <p>{vehicle.registration_plate || "Plate not recorded"} · Disc {vehicle.disc_expires_at || "expiry not recorded"} · Insurance {vehicle.insurance_verified ? "verified" : "pending"}</p>
        </div>
        {vehicle.is_active
          ? <span>Active vehicle</span>
          : <button type="button" disabled={!vehicle.insurance_verified} onClick={() => void activateVehicle(vehicle)}>Use vehicle</button>}
      </article>)}
      <form className="portal-form" onSubmit={(event) => void addVehicle(event)}>
        <h3>Add vehicle</h3>
        <label>Vehicle class <select name="vehicleClass" required>
          <option value="bicycle">Bicycle / e-bike</option><option value="motorbike">Motorbike</option>
          <option value="car">Car</option><option value="bakkie">Bakkie</option>
        </select></label>
        <label>Make and model <input name="makeModel" maxLength={120} /></label>
        <label>Registration plate <input name="registrationPlate" maxLength={24} /></label>
        <label>License disc expiry <input name="discExpiresAt" type="date" /></label>
        <button className="portal-primary" type="submit">Submit vehicle for verification</button>
      </form>
    </section>}

    {activeTab === "settings" && <section className="portal-card">
      <h2>Settings &amp; safety</h2>
      <label><input type="checkbox" defaultChecked={profile.low_data_mode}
        onChange={(event) => void saveSettings({ lowDataMode: event.target.checked })} /> Low-data mode</label>
      <label><input type="checkbox" defaultChecked={profile.battery_saver_gps}
        onChange={(event) => void saveSettings({ batterySaverGps: event.target.checked })} /> Battery-saver GPS</label>
      <label><input type="checkbox" checked={chimeEnabled} onChange={(event) => {
        const enabled = event.target.checked;
        try {
          localStorage.setItem("get-it-driver-alert-chime", enabled ? "on" : "off");
          if (enabled && !audioContext.current) {
            audioContext.current = new AudioContext();
            void audioContext.current.resume();
          }
          setChimeEnabled(enabled);
        } catch {
          setMessage("Alert preference could not be saved on this device.");
        }
      }} /> Dispatch offer alert chime enabled</label>
      <h3>Offline handoff queue</h3>
      {offlineQueue.length
        ? <p>{offlineQueue.length} handoff{offlineQueue.length === 1 ? "" : "s"} need re-entry when online. PINs are not stored on this device.</p>
        : <p className="portal-muted">No queued handoffs.</p>}
      <h3>Safety report</h3>
      <label>Related delivery
        <select value={incidentOrderId} onChange={(event) => setIncidentOrderId(event.target.value)}>
          <option value="">Choose an active delivery</option>
          {orders.map((order) => <option value={order.id} key={order.id}>Order {order.id.slice(0, 8)}</option>)}
        </select>
      </label>
      <label>Incident notes <textarea value={incidentNotes} maxLength={2000}
        onChange={(event) => setIncidentNotes(event.target.value)} /></label>
      <button type="button" onClick={() => void reportIncident("store_closed")}>Report a closed store</button>
      <button type="button" onClick={() => void reportIncident("rating_appeal")}>Appeal an unfair rating or delay</button>
    </section>}
  </div>;
}

function localizedStatus(status: string, t: ReturnType<typeof useLocale>["t"]): string {
  switch (status) {
    case "assigned": return t("status.assigned");
    case "in_progress": return t("status.inProgress");
    case "pending":
    case "pending_payment": return t("status.pending");
    case "preparing": return t("status.preparing");
    case "ready_for_pickup": return t("status.ready");
    case "completed": return t("status.completed");
    default: return status.replaceAll("_", " ");
  }
}

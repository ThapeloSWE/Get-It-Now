"use client";

import { useEffect, useState } from "react";
import { useTheme } from "../useTheme";
import { createSupabaseBrowserClient } from "../../lib/supabase/browser";
import { OrderChatDrawer } from "../chat/OrderChatDrawer";
import { hasWhatsAppOrderConsent } from "../../lib/messaging/whatsapp-link";

type SubstitutionRule = "contact_first" | "closest_match" | "auto_refund";
interface AccountProfile {
  display_name: string;
  full_name: string | null;
  wallet_balance_minor: number;
  referral_code: string | null;
  low_data_mode: boolean;
  default_substitution_rule: SubstitutionRule;
  cutlery_default: boolean;
  notification_prefs: {
    order_updates?: { push?: boolean; email?: boolean; whatsapp?: boolean };
    promos?: { push?: boolean; email?: boolean; whatsapp?: boolean };
  } | null;
}
type NotificationPreferences = NonNullable<AccountProfile["notification_prefs"]>;
interface SavedAddress {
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
interface FavoriteList { id: string; list_type: string; name: string; vendor_id: string | null; items: unknown }
interface BuyerOrder { id: string; status: string; created_at: string; pin: string | null }
interface WalletEntry { id: string; entry_type: string; amount_minor: number; balance_after_minor: number; description: string; created_at: string }
interface AccountBooking {
  id: string;
  vendor_name: string | null;
  service_name: string | null;
  scheduled_start: string;
  status: string;
  total_minor: number;
}
interface AccountNotification {
  id: string;
  title: string;
  body: string;
  kind: string;
  link: string | null;
  read_at: string | null;
  created_at: string;
}

const tabs = ["Orders & PIN", "Addresses", "Wallet & promos", "Favorites & lists", "Services & bookings", "Notifications", "App & data", "Profile & security"] as const;
type AccountTab = typeof tabs[number];
const accountSectionTabs: Record<string, AccountTab> = {
  orders: "Orders & PIN",
  addresses: "Addresses",
  wallet: "Wallet & promos",
  favorites: "Favorites & lists",
  bookings: "Services & bookings",
  notifications: "Notifications",
  preferences: "App & data",
  security: "Profile & security",
  profile: "Profile & security",
};

export function AccountDashboard({ email, phone, defaultTown, profile, addresses: initialAddresses, favorites, orders, initialSection }: {
  email: string;
  phone: string | null;
  defaultTown: string | null;
  profile: AccountProfile;
  addresses: SavedAddress[];
  favorites: FavoriteList[];
  orders: BuyerOrder[];
  initialSection?: string;
}) {
  const [activeTab, setActiveTab] = useState<AccountTab>(accountSectionTabs[initialSection ?? ""] ?? tabs[0]);
  const [addresses, setAddresses] = useState(initialAddresses);
  const [editingAddress, setEditingAddress] = useState<SavedAddress | null>(null);
  const [savedLists, setSavedLists] = useState(favorites);
  const [fullName, setFullName] = useState(profile.full_name ?? profile.display_name);
  const [phoneValue, setPhoneValue] = useState(phone ?? "");
  const [townValue, setTownValue] = useState(defaultTown ?? "");
  const [notificationPrefs, setNotificationPrefs] = useState<NotificationPreferences>(profile.notification_prefs ?? {});
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [walletLedger, setWalletLedger] = useState<WalletEntry[]>([]);
  const [walletError, setWalletError] = useState("");
  const [bookings, setBookings] = useState<AccountBooking[]>([]);
  const [bookingsError, setBookingsError] = useState("");
  const [notifications, setNotifications] = useState<AccountNotification[]>([]);
  const [notificationsError, setNotificationsError] = useState("");
  const { dark, toggleTheme } = useTheme();
  const prefs = notificationPrefs;
  const activeTabDescription: Record<AccountTab, string> = {
    "Orders & PIN": "Track deliveries, review recent orders, and access your secure handoff PINs.",
    "Addresses": "Manage delivery locations and landmarks for your orders.",
    "Wallet & promos": "Review your wallet activity and referral details.",
    "Favorites & lists": "Keep preferred stores and reusable shopping lists together.",
    "Services & bookings": "Review your service appointments and booking status.",
    "Notifications": "Review order, delivery and account updates.",
    "App & data": "Choose notification, display, and low-data preferences.",
    "Profile & security": "Update your account details and manage privacy and sign-in security.",
  };

  useEffect(() => {
    if (activeTab !== "Wallet & promos") return;
    let active = true;
    void (async () => {
      try {
        const supabase = createSupabaseBrowserClient();
        const { data: { session } } = await supabase.auth.getSession();
        if (!session?.access_token) throw new Error("Sign in again to view your wallet.");
        const response = await fetch("/api/payments/wallet", {
          headers: { authorization: `Bearer ${session.access_token}` },
          cache: "no-store",
        });
        const payload: unknown = await response.json();
        if (!response.ok || !payload || typeof payload !== "object"
          || !("ledger" in payload) || !Array.isArray(payload.ledger)) {
          throw new Error("Wallet history is unavailable.");
        }
        if (active) setWalletLedger(payload.ledger as WalletEntry[]);
      } catch (reason) {
        if (active) setWalletError(reason instanceof Error ? reason.message : "Wallet history is unavailable.");
      }
    })();
    return () => { active = false; };
  }, [activeTab]);

  useEffect(() => {
    if (activeTab !== "Services & bookings") return;
    let active = true;
    void fetch("/api/account/bookings", { cache: "no-store" }).then(async (response) => {
      const payload: unknown = await response.json();
      if (!response.ok || !isRecord(payload) || !Array.isArray(payload.bookings)) {
        throw new Error("Service bookings could not be loaded.");
      }
      if (active) setBookings(payload.bookings.filter(isAccountBooking));
    }).catch((reason: unknown) => {
      if (active) setBookingsError(reason instanceof Error ? reason.message : "Service bookings could not be loaded.");
    });
    return () => { active = false; };
  }, [activeTab]);

  useEffect(() => {
    if (activeTab !== "Notifications") return;
    let active = true;
    void fetch("/api/account/notifications", { cache: "no-store" }).then(async (response) => {
      const payload: unknown = await response.json();
      if (!response.ok || !isRecord(payload) || !Array.isArray(payload.notifications)) {
        throw new Error("Notifications could not be loaded.");
      }
      if (active) setNotifications(payload.notifications.filter(isAccountNotification));
    }).catch((reason: unknown) => {
      if (active) setNotificationsError(reason instanceof Error ? reason.message : "Notifications could not be loaded.");
    });
    return () => { active = false; };
  }, [activeTab]);

  async function markNotificationRead(id?: string) {
    setMessage("");
    try {
      const response = await fetch("/api/account/notifications", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(id ? { id } : { markAllRead: true }),
      });
      if (!response.ok) throw new Error("Notification status could not be updated.");
      const readAt = new Date().toISOString();
      setNotifications((current) => current.map((notification) =>
        (!id || notification.id === id) ? { ...notification, read_at: readAt } : notification,
      ));
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Notification status could not be updated.");
    }
  }

  async function saveSettings(values: Record<string, unknown>): Promise<boolean> {
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch("/api/account/settings", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(values),
      });
      if (!response.ok) throw new Error("Account preferences could not be saved.");
      setMessage("Preferences saved.");
      return true;
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Account preferences could not be saved.");
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function updateNotificationPreference(
    group: "order_updates" | "promos",
    channel: "push" | "email" | "whatsapp",
    enabled: boolean,
  ) {
    const currentOrderUpdates = notificationPrefs.order_updates ?? {};
    const currentPromos = notificationPrefs.promos ?? {};
    const orderUpdates = {
      push: currentOrderUpdates.push ?? false,
      email: currentOrderUpdates.email ?? false,
      whatsapp: currentOrderUpdates.whatsapp ?? false,
    };
    const promos = {
      push: currentPromos.push ?? false,
      email: currentPromos.email ?? false,
      whatsapp: currentPromos.whatsapp ?? false,
    };
    if (group === "order_updates") orderUpdates[channel] = enabled;
    else promos[channel] = enabled;
    const nextPreferences: NotificationPreferences = { order_updates: orderUpdates, promos };
    if (await saveSettings({ notificationPrefs: nextPreferences })) setNotificationPrefs(nextPreferences);
  }

  async function addAddress(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch("/api/account/addresses", {
        method: editingAddress ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...(editingAddress ? { action: "edit", id: editingAddress.id } : {}),
          label: form.get("label"),
          province: String(form.get("province") ?? "").trim() || null,
          district: String(form.get("district") ?? "").trim() || null,
          streetAddress: form.get("streetAddress"),
          landmarkNotes: String(form.get("landmarkNotes") ?? "").trim() || null,
          latitude: String(form.get("latitude") ?? "").trim() ? Number(form.get("latitude")) : null,
          longitude: String(form.get("longitude") ?? "").trim() ? Number(form.get("longitude")) : null,
          handoverPreference: form.get("handoverPreference"),
          isDefault: form.get("isDefault") === "on",
        }),
      });
      if (!response.ok) throw new Error("Address could not be saved.");
      window.location.reload();
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Address could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  async function setDefaultAddress(id: string) {
    setMessage("");
    try {
      const response = await fetch("/api/account/addresses", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "default", id }),
      });
      if (!response.ok) throw new Error("Default address could not be updated.");
      setAddresses((current) => current.map((address) => ({ ...address, is_default: address.id === id })));
      setMessage("Default delivery address updated.");
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Default address could not be updated.");
    }
  }

  async function deleteAddress(id: string) {
    const response = await fetch("/api/account/addresses", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id }),
    });
    if (!response.ok) {
      setMessage("Address could not be deleted.");
      return;
    }
    setAddresses((current) => current.filter((address) => address.id !== id));
  }

  async function saveShoppingList(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const response = await fetch("/api/account/favorites-lists", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ listType: "shopping_list", name: form.get("listName"), items: [] }),
    });
    if (!response.ok) {
      setMessage("Shopping list could not be saved.");
      return;
    }
    const payload = await response.json() as { list?: FavoriteList };
    const savedList = payload.list;
    if (savedList) setSavedLists((current) => [savedList, ...current]);
    formElement.reset();
  }

  async function deleteSavedList(id: string) {
    const response = await fetch("/api/account/favorites-lists", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id }),
    });
    if (!response.ok) {
      setMessage("Saved list could not be removed.");
      return;
    }
    setSavedLists((current) => current.filter((entry) => entry.id !== id));
  }

  async function copyPin(pin: string) {
    try {
      await navigator.clipboard.writeText(pin);
      setMessage("Handoff PIN copied.");
    } catch {
      setMessage("PIN could not be copied. Select and copy it manually.");
    }
  }

  function exportData(format: "json" | "csv") {
    void fetch(`/api/account/popia-export${format === "csv" ? "?format=csv" : ""}`).then(async (response) => {
      if (!response.ok) throw new Error("POPIA export could not be downloaded.");
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `get-it-now-popia-export.${format}`;
      link.click();
      URL.revokeObjectURL(url);
    }).catch((reason: unknown) => setMessage(reason instanceof Error ? reason.message : "POPIA export failed."));
  }

  async function requestAccountDeletion() {
    if (!window.confirm("Submit an account deletion and anonymization request? Your data is not deleted until it is reviewed.")) return;
    setDeletingAccount(true);
    setMessage("");
    try {
      const response = await fetch("/api/account/popia-export", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      });
      if (!response.ok) throw new Error("Account deletion request could not be submitted.");
      setMessage("Account deletion request submitted for review.");
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Account deletion request failed.");
    } finally {
      setDeletingAccount(false);
    }
  }

  async function signOutAllSessions() {
    if (!window.confirm("Sign out of Get It Now on all devices?")) return;
    setMessage("");
    try {
      const response = await fetch("/api/account/sessions", { method: "POST" });
      if (!response.ok) throw new Error("Active sessions could not be signed out.");
      await createSupabaseBrowserClient().auth.signOut({ scope: "global" }).catch(() => undefined);
      window.location.replace("/login");
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Active sessions could not be signed out.");
    }
  }

  async function sendPasswordReset() {
    setSaving(true);
    setMessage("");
    try {
      const supabase = createSupabaseBrowserClient();
      const callback = new URL("/auth/callback", "https://getitnow.org.za");
      callback.searchParams.set("next", "/account?section=security");
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: callback.toString(),
      });
      if (error) throw error;
      setMessage("A password reset link has been sent to your email.");
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Password reset could not be started.");
    } finally {
      setSaving(false);
    }
  }

  return <div className="portal-grid account-dashboard-grid">
    <nav className="portal-card account-tabs" aria-label="Buyer account sections">
      <div className="account-tabs-heading">
        <span>GET IT NOW</span>
        <strong>My account</strong>
      </div>
      {tabs.map((tab) => <button key={tab} type="button" aria-pressed={activeTab === tab}
        aria-controls="account-tab-content" onClick={() => setActiveTab(tab)}>{tab}<span aria-hidden="true">›</span></button>)}
    </nav>
    <div className="account-dashboard-content" id="account-tab-content">
      <header className="account-dashboard-heading">
        <span>ACCOUNT CENTER</span>
        <h1>{activeTab}</h1>
        <p>{activeTabDescription[activeTab]}</p>
      </header>
      {message && <p className="portal-notice" role="status">{message}</p>}

    {activeTab === "Orders & PIN" && <section className="portal-card account-settings-panel">
      <h1>My orders &amp; live PIN</h1>
      {orders.length === 0 && <p className="portal-muted">Your orders will appear here.</p>}
      {orders.map((order) => <article className="portal-order" key={order.id}>
        <strong>Order {order.id.slice(0, 8)} · {order.status}</strong>
        <p>{new Date(order.created_at).toLocaleString()}</p>
        {order.pin && <div className="portal-pin-card">
          <span>4-digit escrow handoff PIN</span><strong>{order.pin}</strong>
          <button type="button" onClick={() => void copyPin(order.pin!)}>Copy PIN</button>
        </div>}
        <OrderChatDrawer orderId={order.id} channels={["buyer_vendor", "buyer_driver"]}
          whatsappConsent={hasWhatsAppOrderConsent(prefs)} />
      </article>)}
    </section>}

    {activeTab === "Addresses" && <section className="portal-card account-settings-panel">
      <h1>Saved addresses &amp; landmarks</h1>
      {addresses.map((address) => <article className="portal-row" key={address.id}>
        <div><strong>{address.label}{address.is_default ? " · Default" : ""}</strong>
          <p>{address.street_address} · {address.district ?? "District not set"} {address.province ?? ""}</p>
          {address.landmark_notes && <p>Landmark: {address.landmark_notes}</p>}
          <p>Recipient contact: {phoneValue || "Add a phone number in Profile & security"}</p>
          <p>Handover: {address.handover_preference}</p>
          {address.latitude !== null && address.longitude !== null && <p>GPS: {address.latitude}, {address.longitude}</p>}
        </div>
        <div className="portal-row-actions">
          <button type="button" onClick={() => setEditingAddress(address)}>Edit</button>
          {!address.is_default && <button type="button" onClick={() => void setDefaultAddress(address.id)}>Set default</button>}
          <button type="button" onClick={() => void deleteAddress(address.id)}>Remove</button>
        </div>
      </article>)}
      <form className="portal-form" key={editingAddress?.id ?? "new-address"} onSubmit={(event) => void addAddress(event)}>
        <h2>{editingAddress ? `Edit ${editingAddress.label}` : "Add address"}</h2>
        <label>Label <input name="label" placeholder="Home, Work, Campus Res" defaultValue={editingAddress?.label ?? ""} required maxLength={80} /></label>
        <label>Street address <input name="streetAddress" defaultValue={editingAddress?.street_address ?? ""} required maxLength={500} /></label>
        <label>Province <input name="province" defaultValue={editingAddress?.province ?? ""} maxLength={80} /></label>
        <label>District <input name="district" defaultValue={editingAddress?.district ?? ""} maxLength={120} /></label>
        <label>Landmark notes <textarea name="landmarkNotes" defaultValue={editingAddress?.landmark_notes ?? ""} maxLength={1000} /></label>
        <label>Latitude <input name="latitude" type="number" min="-90" max="90" step="any" defaultValue={editingAddress?.latitude ?? ""} /></label>
        <label>Longitude <input name="longitude" type="number" min="-180" max="180" step="any" defaultValue={editingAddress?.longitude ?? ""} /></label>
        <label>Handover preference <select name="handoverPreference" defaultValue={editingAddress?.handover_preference ?? "direct"}><option value="direct">Direct</option><option value="gate">Gate</option><option value="security">Security</option></select></label>
        {!editingAddress && <label><input name="isDefault" type="checkbox" defaultChecked={addresses.length === 0} /> Set as default</label>}
        <div className="portal-row-actions">
          <button className="portal-primary" disabled={saving}>{saving ? "Saving…" : editingAddress ? "Save address" : "Add address"}</button>
          {editingAddress && <button type="button" onClick={() => setEditingAddress(null)}>Cancel</button>}
        </div>
      </form>
    </section>}

    {activeTab === "Wallet & promos" && <section className="portal-card account-settings-panel">
      <h1>Wallet &amp; promos</h1>
      <p>Get It Now Wallet: <strong>R{(profile.wallet_balance_minor / 100).toFixed(2)}</strong></p>
      <h2>Recent wallet activity</h2>
      {walletError && <p role="alert">{walletError}</p>}
      {walletLedger.length === 0 && !walletError && <p className="portal-muted">No wallet transactions yet.</p>}
      {walletLedger.map((entry) => <article className="portal-row" key={entry.id}>
        <div><strong>{entry.description}</strong><p>{new Date(entry.created_at).toLocaleString()}</p></div>
        <span>{entry.entry_type === "debit_checkout" ? "−" : "+"}R{(entry.amount_minor / 100).toFixed(2)}</span>
      </article>)}
      <h2>Refer a friend</h2>
      <p>Your referral code: <strong>{profile.referral_code ?? "A code will be assigned soon"}</strong></p>
      <p className="portal-muted">Promo vouchers and store nominations will appear here when available.</p>
    </section>}

    {activeTab === "Favorites & lists" && <section className="portal-card account-settings-panel">
      <h1>Favorites &amp; lists</h1>
      {savedLists.length === 0 && <p className="portal-muted">Save stores and reusable shopping lists to find them here.</p>}
      {savedLists.map((list) => <article className="portal-row" key={list.id}>
        <div><strong>{list.name}</strong><p>{list.list_type === "favorite_store" ? "Favorite store" : "Shopping list"}</p></div>
        {list.vendor_id && <a href={`/stores/${list.vendor_id}`}>Open store</a>}
        <button type="button" onClick={() => void deleteSavedList(list.id)}>Remove</button>
      </article>)}
      <form className="portal-form" onSubmit={(event) => void saveShoppingList(event)}>
        <label>New checklist <input name="listName" placeholder="Monthly groceries, Braai supplies" required maxLength={120} /></label>
        <button className="portal-primary" type="submit">Create checklist</button>
      </form>
    </section>}

    {activeTab === "Services & bookings" && <section className="portal-card account-settings-panel">
      <h1>My service bookings</h1>
      {bookingsError && <p role="alert" className="portal-error">{bookingsError}</p>}
      {!bookingsError && bookings.length === 0 && <p className="portal-muted">You have no service bookings yet.</p>}
      {bookings.map((booking) => <article className="portal-row" key={booking.id}>
        <div>
          <strong>{booking.service_name ?? "Service booking"}</strong>
          <p>{booking.vendor_name ?? "Local provider"} · {new Date(booking.scheduled_start).toLocaleString()}</p>
        </div>
        <span>{booking.status.replaceAll("_", " ")} · R{(booking.total_minor / 100).toFixed(2)}</span>
      </article>)}
    </section>}

    {activeTab === "Notifications" && <section className="portal-card account-settings-panel">
      <div className="account-notification-heading">
        <div><h1>Notifications</h1><p className="portal-muted">Order, delivery and account updates.</p></div>
        {notifications.some((notification) => !notification.read_at) &&
          <button type="button" onClick={() => void markNotificationRead()}>Mark all as read</button>}
      </div>
      {notificationsError && <p role="alert" className="portal-error">{notificationsError}</p>}
      {!notificationsError && notifications.length === 0 && <p className="portal-muted">You have no notifications.</p>}
      {notifications.map((notification) => <article className={`portal-row account-notification${notification.read_at ? "" : " is-unread"}`} key={notification.id}>
        <div>
          <strong>{notification.title}</strong><p>{notification.body}</p>
          <small>{new Date(notification.created_at).toLocaleString()} · {notification.kind}</small>
        </div>
        <div className="portal-row-actions">
          {notification.link && <a href={notification.link}>View update</a>}
          {!notification.read_at && <button type="button" onClick={() => void markNotificationRead(notification.id)}>Mark read</button>}
        </div>
      </article>)}
    </section>}

    {activeTab === "App & data" && <section className="portal-card portal-form account-settings-panel">
      <h1>App &amp; data preferences</h1>
      <label><input type="checkbox" defaultChecked={profile.low_data_mode} disabled={saving}
        onChange={(event) => void saveSettings({ lowDataMode: event.target.checked })} /> Low-data / lite image mode</label>
      <label>Default substitution
        <select defaultValue={profile.default_substitution_rule} disabled={saving}
          onChange={(event) => void saveSettings({ defaultSubstitutionRule: event.target.value as SubstitutionRule })}>
          <option value="contact_first">Contact me first</option><option value="closest_match">Closest match</option><option value="auto_refund">Refund unavailable item</option>
        </select>
      </label>
      <label><input type="checkbox" defaultChecked={profile.cutlery_default} disabled={saving}
        onChange={(event) => void saveSettings({ cutleryDefault: event.target.checked })} /> Include cutlery by default</label>
      <button type="button" onClick={toggleTheme}>{dark ? "Switch to day theme" : "Switch to night theme"}</button>
      {(["order_updates", "promos"] as const).map((group) => <fieldset className="account-notification-preferences" key={group}>
        <legend>{group === "order_updates" ? "Order and delivery updates" : "Promotional offers"}</legend>
        {(["push", "email", "whatsapp"] as const).map((channel) => <label key={`${group}-${channel}`}>
          <input type="checkbox" checked={prefs[group]?.[channel] ?? false} disabled={saving}
            onChange={(event) => void updateNotificationPreference(group, channel, event.target.checked)} />
          {channel === "push" ? "Push notification" : channel === "email" ? "Email" : "WhatsApp"}
        </label>)}
      </fieldset>)}
    </section>}

    {activeTab === "Profile & security" && <section className="portal-card account-settings-panel profile-security-panel">
      <header className="profile-security-card-heading">
        <p className="admin-eyebrow">PERSONAL ACCOUNT</p>
        <h2>Profile &amp; security</h2>
        <p>Keep your contact details current and manage your account data.</p>
      </header>
      <dl className="profile-security-summary">
        <div><dt>Full name</dt><dd>{fullName}</dd></div>
        <div><dt>Email</dt><dd>{email || "Not available"}</dd></div>
        <div><dt>Phone</dt><dd>{phoneValue || "Not provided"} <span>(no SMS verification)</span></dd></div>
        <div><dt>Default town</dt><dd>{townValue || "Not set"}</dd></div>
      </dl>
      <section className="profile-security-section">
        <div className="profile-security-section-heading">
          <h3>Personal details</h3>
          <p>Update how stores and couriers can reach you.</p>
        </div>
        <form className="portal-form profile-form" onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const firstName = String(form.get("firstName") ?? "").trim();
          const lastName = String(form.get("lastName") ?? "").trim();
          const nextPhone = String(form.get("phone") ?? "").trim();
          const nextTown = String(form.get("defaultTown") ?? "").trim();
          void saveSettings({ firstName, lastName, phone: nextPhone, defaultTown: nextTown }).then((saved) => {
            if (saved) {
              setFullName(`${firstName} ${lastName}`);
              setPhoneValue(nextPhone);
              setTownValue(nextTown);
            }
          });
        }}>
          <label>First name <input name="firstName" defaultValue={fullName.split(/\s+/)[0] ?? ""} required maxLength={80} /></label>
          <label>Last name <input name="lastName" defaultValue={fullName.split(/\s+/).slice(1).join(" ")} required maxLength={80} /></label>
          <label>Phone number <input name="phone" type="tel" autoComplete="tel" defaultValue={phoneValue} minLength={10} maxLength={25} required /></label>
          <label>Preferred town / corridor <input name="defaultTown" defaultValue={townValue} maxLength={120} /></label>
          <button type="submit" disabled={saving}>{saving ? "Saving…" : "Save profile"}</button>
        </form>
      </section>
      <section className="profile-security-section">
        <div className="profile-security-section-heading">
          <h3>Privacy &amp; sign-in security</h3>
          <p>Your email is used to sign in. Export or manage your personal data at any time.</p>
        </div>
        <div className="profile-security-actions">
          <button type="button" onClick={() => exportData("json")}>Export data (JSON)</button>
          <button type="button" onClick={() => exportData("csv")}>Export data (CSV)</button>
          <button type="button" disabled={saving || !email} onClick={() => void sendPasswordReset()}>
            {saving ? "Sending…" : "Send password reset email"}
          </button>
          <button type="button" onClick={() => void signOutAllSessions()}>Sign out all devices</button>
          <button className="profile-delete-action" type="button" disabled={deletingAccount} onClick={() => void requestAccountDeletion()}>
            {deletingAccount ? "Submitting…" : "Request account deletion"}
          </button>
        </div>
      </section>
    </section>}
    </div>
  </div>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAccountBooking(value: unknown): value is AccountBooking {
  return isRecord(value)
    && typeof value.id === "string"
    && (value.vendor_name === null || typeof value.vendor_name === "string")
    && (value.service_name === null || typeof value.service_name === "string")
    && typeof value.scheduled_start === "string"
    && typeof value.status === "string"
    && typeof value.total_minor === "number"
    && Number.isFinite(value.total_minor);
}

function isAccountNotification(value: unknown): value is AccountNotification {
  return isRecord(value)
    && typeof value.id === "string"
    && typeof value.title === "string"
    && typeof value.body === "string"
    && typeof value.kind === "string"
    && (value.link === null || typeof value.link === "string")
    && (value.read_at === null || typeof value.read_at === "string")
    && typeof value.created_at === "string";
}

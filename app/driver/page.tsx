import { PortalEntry } from "../../components/PortalEntry";
import Link from "next/link";
import { BrandLogo } from "../../components/BrandLogo";
import { DriverDashboard } from "../../components/driver/DriverDashboard";
import { DriverOnboardingForm } from "../../components/driver/DriverOnboardingForm";
import { createSupabaseServerClient } from "../../lib/supabase/server";
import { hasWhatsAppOrderConsent } from "../../lib/messaging/whatsapp-link";
import { getSignupProfileDefaults } from "../../lib/auth/signup-profile";
import "../../components/admin/admin.css";

export const dynamic = "force-dynamic";

export default async function DriverPage() {
  let supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  try {
    supabase = await createSupabaseServerClient();
  } catch {
    return <PortalEntry kind="driver" unavailable />;
  }
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return <PortalEntry kind="driver" />;
  const signupDefaults = getSignupProfileDefaults(user.user_metadata);

  const { data: profile, error: profileError } = await supabase.from("driver_profiles")
    .select("vehicle_class,max_volume_l,is_verified,is_online,duty_status,preferred_zones,heading_home_lat,heading_home_lng,active_vehicle_class,max_batch_orders,auto_accept_min_minor,low_data_mode,battery_saver_gps,thermal_bag_verified,verified_courier_badge,license_expires_at,disc_expires_at")
    .eq("profile_id", user.id)
    .maybeSingle();
  if (profileError) return <main className="portal-shell"><p role="alert">Driver data is unavailable. Check your profile and database migration.</p></main>;
  const { data: accountProfile, error: accountProfileError } = await supabase.from("profiles")
    .select("notification_prefs").eq("id", user.id).maybeSingle();
  if (accountProfileError || !accountProfile) {
    return <main className="portal-shell"><p role="alert">Your notification preferences could not be loaded.</p></main>;
  }
  const whatsappConsent = hasWhatsAppOrderConsent(accountProfile.notification_prefs);
  return <main className="portal-shell">
    <header className="portal-header"><Link href="/"><BrandLogo theme="dark" /></Link><span>DRIVER PORTAL</span></header>
    {!profile ? <>
      <h1>Deliver with Get It Now</h1>
      <p>Apply to receive local delivery offers. Dispatch requires manual verification and location access.</p>
      <DriverOnboardingForm initialFirstName={signupDefaults.firstName}
        initialLastName={signupDefaults.lastName} initialPhone={signupDefaults.phone} />
    </> : await renderDashboard(supabase, user.id, profile, whatsappConsent)}
  </main>;
}

async function renderDashboard(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  userId: string,
  profile: {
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
  },
  whatsappConsent: boolean,
) {
  const [{ data: offers, error: offerError }, { data: orders, error: orderError }] = await Promise.all([
    supabase.from("dispatch_offers")
      .select("id,order_id,expires_at")
      .eq("driver_id", userId)
      .eq("status", "offered")
      .gt("expires_at", new Date().toISOString())
      .order("expires_at", { ascending: true })
      .limit(20),
    supabase.from("orders")
      .select("id,status,created_at,is_reverse_trip,buyer_collection_status,buyer_collection_delivered_vendor_ids,collection_notes,order_vendors(vendor_id,order_items(category_snapshot,requires_buyer_collection))")
      .eq("assigned_driver_id", userId)
      .in("status", ["assigned", "in_progress"])
      .order("created_at", { ascending: false })
      .limit(50),
  ]);
  if (offerError || orderError) return <p role="alert">Dispatch queue could not be loaded.</p>;
  const deliveryOrders = (orders ?? []).map((order) => ({
    id: order.id,
    status: order.status,
    created_at: order.created_at,
    is_reverse_trip: order.is_reverse_trip,
    buyer_collection_status: order.buyer_collection_status,
    collection_stores_remaining: order.is_reverse_trip
      ? order.order_vendors?.filter((vendor) =>
        vendor.order_items?.some((item) => item.requires_buyer_collection),
      ).filter((vendor) =>
        !(order.buyer_collection_delivered_vendor_ids ?? []).includes(vendor.vendor_id),
      ).length ?? 0
      : 0,
    collection_notes: order.collection_notes,
    contains_alcohol: order.order_vendors?.some((vendor) =>
      vendor.order_items?.some((item) => item.category_snapshot?.toLowerCase() === "alcohol"),
    ) ?? false,
  }));
  return <DriverDashboard profile={profile} offers={offers ?? []} orders={deliveryOrders}
    whatsappConsent={whatsappConsent} />;
}

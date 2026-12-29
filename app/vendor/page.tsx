import { PortalEntry } from "../../components/PortalEntry";
import Link from "next/link";
import { BrandLogo } from "../../components/BrandLogo";
import type { VendorAccessRole, VendorCatalogItem, VendorOrderRow } from "../../components/vendor/VendorDashboard";
import { VendorDashboard } from "../../components/vendor/VendorDashboard";
import { createSupabaseServerClient } from "../../lib/supabase/server";
import { hasWhatsAppOrderConsent } from "../../lib/messaging/whatsapp-link";
import "../../components/admin/admin.css";

export const dynamic = "force-dynamic";
interface VendorWorkspace {
  id: string;
  display_name: string;
  status: string;
  district: string | null;
  payout_tier?: "daily_10" | "biweekly_5";
  payout_schedule?: "weekly" | "48h";
  commission_rate_bps?: number;
  allow_customer_messaging?: boolean;
  vendor_type: "retail" | "service" | "hybrid";
  operational_status?: "open" | "paused" | "closed";
  service_delivery_mode?: "on_site" | "house_call" | "both";
  busy_buffer_minutes?: number;
  auto_accept_orders?: boolean;
  emergency_callout_active?: boolean;
  bio?: string | null;
  tagline?: string | null;
  landmark_directions?: string | null;
  min_order_minor?: number;
  fulfillment_mode?: "delivery" | "collection" | "both";
  packaging_fee_minor?: number;
  vat_registered?: boolean;
  vat_number?: string | null;
  house_call_radius_km?: number;
  house_call_free_km?: number;
  house_call_rate_per_km_minor?: number;
  emergency_surcharge_minor?: number;
  slot_interval_minutes?: number;
  turnaround_buffer_minutes?: number;
  simultaneous_capacity?: number;
  min_lead_time_hours?: number;
  max_advance_days?: number;
  deposit_percent?: number;
  cancellation_cutoff_hours?: number;
  noshow_grace_minutes?: number;
  redo_guarantee_hours?: number;
}
interface OwnerOrderRow {
  id: string;
  order_id: string;
  status: string;
  created_at: string;
  order_vendor_financials: { vendor_share_minor: number; commission_minor: number } | Array<{ vendor_share_minor: number; commission_minor: number }> | null;
}
interface StaffQueueRow {
  order_id: string;
  vendor_order_id: string;
  order_status: string;
  workflow_status: string;
  created_at: string;
  items: Array<{ name: string; quantity: number }>;
}

export default async function VendorPage() {
  let supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  try {
    supabase = await createSupabaseServerClient();
  } catch {
    return <PortalEntry kind="vendor" unavailable />;
  }
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return <PortalEntry kind="vendor" />;
  const { data: accountProfile, error: accountProfileError } = await supabase.from("profiles")
    .select("notification_prefs").eq("id", user.id).maybeSingle();
  if (accountProfileError || !accountProfile) {
    return <main className="portal-shell"><p role="alert">Your notification preferences could not be loaded.</p></main>;
  }
  const whatsappConsent = hasWhatsAppOrderConsent(accountProfile.notification_prefs);

  const { data: ownedVendor, error: vendorError } = await supabase.from("vendors")
    .select("id,display_name,status,district,payout_tier,payout_schedule,commission_rate_bps,allow_customer_messaging,vendor_type,operational_status,service_delivery_mode,busy_buffer_minutes,auto_accept_orders,emergency_callout_active,bio,tagline,landmark_directions,min_order_minor,fulfillment_mode,packaging_fee_minor,vat_registered,vat_number,house_call_radius_km,house_call_free_km,house_call_rate_per_km_minor,emergency_surcharge_minor,slot_interval_minutes,turnaround_buffer_minutes,simultaneous_capacity,min_lead_time_hours,max_advance_days,deposit_percent,cancellation_cutoff_hours,noshow_grace_minutes,redo_guarantee_hours")
    .eq("owner_id", user.id)
    .maybeSingle();
  if (vendorError) return <main className="portal-shell"><p role="alert">Vendor data is unavailable. Apply the commercial portal database migration and retry.</p></main>;
  let vendor: VendorWorkspace | null = ownedVendor;
  let role: VendorAccessRole = "owner";
  if (!vendor) {
    const { data: staff, error: staffError } = await supabase.from("vendor_staff")
      .select("vendor_id,staff_role")
      .eq("user_id", user.id)
      .eq("is_active", true)
      .maybeSingle();
    if (staffError) return <main className="portal-shell"><p role="alert">Your worker access could not be loaded.</p></main>;
    if (staff) {
      role = staff.staff_role as Exclude<VendorAccessRole, "owner">;
      const { data: assignedVendor, error: assignedVendorError } = await supabase.from("vendors")
        .select("id,display_name,status,district,vendor_type,operational_status,service_delivery_mode,busy_buffer_minutes,auto_accept_orders,emergency_callout_active,bio,tagline,landmark_directions,min_order_minor,fulfillment_mode,packaging_fee_minor,vat_registered,vat_number,house_call_radius_km,house_call_free_km,house_call_rate_per_km_minor,emergency_surcharge_minor,slot_interval_minutes,turnaround_buffer_minutes,simultaneous_capacity,min_lead_time_hours,max_advance_days,deposit_percent,cancellation_cutoff_hours,noshow_grace_minutes,redo_guarantee_hours")
        .eq("id", staff.vendor_id)
        .maybeSingle();
      if (assignedVendorError) return <main className="portal-shell"><p role="alert">Your assigned store is unavailable.</p></main>;
      vendor = assignedVendor;
    }
  }
  if (!vendor) return <main className="portal-shell">
    <header className="portal-header"><Link href="/"><BrandLogo theme="dark" /></Link><span>VENDOR PORTAL</span></header>
    <h1>Set up your store</h1>
    <p>Apply to sell products or offer local services.</p>
    <Link className="cart-checkout-link" href="/vendor/onboarding">Start vendor onboarding</Link>
  </main>;

  const canCatalog = role === "owner" || role === "manager" || role === "catalog_clerk";
  const canOrders = role === "owner" || role === "manager" || role === "cashier_orders" || role === "dispatch_handoff";
  let catalog: VendorCatalogItem[] = [];
  let orderRows: VendorOrderRow[] = [];
  if (canCatalog) {
    const { data, error } = await supabase.from("catalog_items")
      .select("id,name,description,item_type,volume_l,price_minor,prep_time_minutes,is_available,image_url,category,stock_qty,low_stock_threshold,is_featured,materials_included,requires_custom_quote,required_vehicle_tier,requires_buyer_collection,collection_type,preparation_state,livestock_class,item_weight_kg,is_fuel_bundle")
      .eq("vendor_id", vendor.id)
      .order("created_at", { ascending: false });
    if (error) return <main className="portal-shell"><p role="alert">Vendor catalog is unavailable. Check that the commercial portal migration is applied.</p></main>;
    catalog = (data ?? []) as VendorCatalogItem[];
  }
  if (role === "owner") {
    const { data: rows, error: orderError } = await supabase.from("order_vendors")
      .select("id,order_id,status,created_at,order_vendor_financials(vendor_share_minor,commission_minor)")
      .eq("vendor_id", vendor.id)
      .order("created_at", { ascending: false })
      .limit(50);
    if (orderError) return <main className="portal-shell"><p role="alert">Vendor order data is unavailable.</p></main>;
    const orderIds = (rows ?? []).map((row) => row.order_id);
    const { data: orderStates, error: statusError } = orderIds.length
      ? await supabase.from("orders").select("id,status,vendor_payout_due_at,is_reverse_trip,buyer_collection_status,collection_notes").in("id", orderIds)
      : { data: [], error: null };
    if (statusError) return <main className="portal-shell"><p role="alert">Order status could not be loaded.</p></main>;
    const stateById = new Map((orderStates ?? []).map((row) => [row.id, row]));
    orderRows = (rows ?? []).map((row: OwnerOrderRow) => {
      const financial = Array.isArray(row.order_vendor_financials) ? row.order_vendor_financials[0] : row.order_vendor_financials;
      return {
        id: row.order_id,
        vendorOrderId: row.id,
        status: stateById.get(row.order_id)?.status ?? row.status,
        workflowStatus: "",
        created_at: row.created_at,
        vendor_payout_due_at: stateById.get(row.order_id)?.vendor_payout_due_at ?? null,
        is_reverse_trip: stateById.get(row.order_id)?.is_reverse_trip ?? false,
        buyer_collection_status: stateById.get(row.order_id)?.buyer_collection_status ?? "completed",
        collection_notes: stateById.get(row.order_id)?.collection_notes ?? null,
        vendor_share_minor: financial?.vendor_share_minor ?? 0,
        commission_minor: financial?.commission_minor ?? 0,
        items: [],
      };
    });
  } else if (canOrders) {
    const { data, error } = await supabase.rpc("vendor_staff_order_queue", { p_vendor_id: vendor.id });
    if (error) return <main className="portal-shell"><p role="alert">Assigned order queue is unavailable.</p></main>;
    orderRows = (data ?? []).map((row: StaffQueueRow) => ({
      id: row.order_id,
      vendorOrderId: row.vendor_order_id,
      status: row.order_status,
      workflowStatus: row.workflow_status,
      created_at: row.created_at,
      vendor_share_minor: 0,
      commission_minor: 0,
      items: row.items ?? [],
    }));
  }

  const orderIds = Array.from(new Set(orderRows.map((order) => order.id)));
  if (orderIds.length > 0 && role !== "owner") {
    const { data: orderStates, error: orderStateError } = await supabase.from("orders")
      .select("id,is_reverse_trip,buyer_collection_status,collection_notes")
      .in("id", orderIds);
    if (orderStateError) return <main className="portal-shell"><p role="alert">Order collection status could not be loaded.</p></main>;
    const collectionById = new Map((orderStates ?? []).map((row) => [row.id, row]));
    orderRows = orderRows.map((order) => ({
      ...order,
      is_reverse_trip: collectionById.get(order.id)?.is_reverse_trip ?? false,
      buyer_collection_status: collectionById.get(order.id)?.buyer_collection_status ?? "completed",
      collection_notes: collectionById.get(order.id)?.collection_notes ?? null,
    }));
  }

  return <main className="portal-shell">
    <header className="portal-header"><Link href="/"><BrandLogo theme="dark" /></Link><span>VENDOR PORTAL</span></header>
    <VendorDashboard
      vendor={vendor}
      initialItems={catalog}
      initialOrders={orderRows}
      role={role}
      isOwner={role === "owner"}
      whatsappConsent={whatsappConsent}
    />
  </main>;
}

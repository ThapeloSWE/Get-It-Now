"use client";

import { useEffect, useState } from "react";
import { ProductImage } from "../customer/ProductImage";
import { OrderChatDrawer } from "../chat/OrderChatDrawer";
import { useLocale } from "../LocaleProvider";
import { createSupabaseBrowserClient } from "../../lib/supabase/browser";
import {
  MERCHANT_COMMISSION_BPS,
  MERCHANT_PAYOUT_SHARE_BPS,
  MERCHANT_SUBSCRIPTION_MINOR,
  PAYOUT_PLANS,
  MARKETPLACE_CATEGORIES,
} from "../../lib/constants.ts";

export type VendorStaffRole = "manager" | "cashier_orders" | "catalog_clerk" | "dispatch_handoff" | "technician";
export type VendorAccessRole = "owner" | VendorStaffRole;

export interface VendorCatalogItem {
  id: string;
  name: string;
  description: string | null;
  item_type: "product" | "service";
  volume_l: number;
  price_minor: number;
  prep_time_minutes: number;
  is_available: boolean;
  image_url: string | null;
  image_urls?: string[] | null;
  category: string;
  department_id?: string | null;
  stock_qty?: number | null;
  low_stock_threshold?: number;
  is_featured?: boolean;
  materials_included?: boolean;
  requires_custom_quote?: boolean;
  required_vehicle_tier?: "any" | "car" | "bakkie" | "truck";
  requires_buyer_collection?: boolean;
  collection_type?: "empties" | "crates" | "gas_cylinder" | "none";
  preparation_state?: "raw_butchery" | "hot_shisanyama" | null;
  livestock_class?: "poultry" | "smallstock" | "cattle" | null;
  item_weight_kg?: number | null;
  is_fuel_bundle?: boolean;
}

export interface VendorOrderRow {
  id: string;
  vendorOrderId: string;
  status: string;
  workflowStatus: string;
  created_at: string;
  vendor_payout_due_at?: string | null;
  is_reverse_trip?: boolean;
  buyer_collection_status?: string;
  collection_notes?: string | null;
  vendor_share_minor: number;
  commission_minor: number;
  items: Array<{ name: string; quantity: number; grossMinor?: number; commissionMinor?: number; netMinor?: number; vehicleClass?: string }>;
  grossMinor?: number;
  markupMinor?: number;
  netMinor?: number;
  vehicleClass?: string;
}

interface VendorInfo {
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

interface StaffMember {
  id: string;
  first_name: string;
  last_name: string;
  email: string;
  staff_role: VendorStaffRole;
  is_active: boolean;
}
interface ServiceBookingRow {
  id: string;
  status: string;
  scheduled_start: string;
  scheduled_end: string;
  booking_mode: string;
  total_minor: number;
  deposit_minor: number;
  intake_answers?: Record<string, unknown> | null;
}
interface SpecialistRow {
  id: string;
  display_name: string;
  specialty: string;
  commission_percent: number;
  is_active: boolean;
}
interface PromotionRow {
  id: string;
  code: string;
  promo_type: string;
  discount_value: number;
  is_active: boolean;
}
interface VendorLedgerRow {
  orderId: string;
  grossMinor: number;
  commissionMinor: number;
  netMinor: number;
}
interface VendorBankDetails {
  bankName: string;
  accountHolder: string;
  accountNumber: string;
  branchCode: string;
  accountType: "cheque" | "savings" | "transmission";
}
interface VendorPayoutRequest {
  id: string;
  payout_speed: string;
  gross_requested_minor: number;
  processing_fee_minor: number;
  net_disbursed_minor: number;
  status: string;
  created_at: string;
}

const staffRoles: Array<{ value: VendorStaffRole; label: string }> = [
  { value: "cashier_orders", label: "Order Packer / Cashier" },
  { value: "catalog_clerk", label: "Catalog Manager" },
  { value: "dispatch_handoff", label: "Dispatch Handoff" },
  { value: "technician", label: "Service Technician" },
  { value: "manager", label: "Store Manager" },
];
const roleLabels = Object.fromEntries(staffRoles.map((role) => [role.value, role.label])) as Record<VendorStaffRole, string>;
const money = (minor: number) => `R${(minor / 100).toFixed(2)}`;

export function VendorDashboard({ vendor, initialItems, initialOrders, role, isOwner, whatsappConsent }: {
  vendor: VendorInfo;
  initialItems: VendorCatalogItem[];
  initialOrders: VendorOrderRow[];
  role: VendorAccessRole;
  isOwner: boolean;
  whatsappConsent: boolean;
}) {
  const { t } = useLocale();
  const [items, setItems] = useState(initialItems);
  const [departments,setDepartments] = useState<Array<{id:string;slug:string;name:string;parent_id:string|null}>>([]);
  const [orders, setOrders] = useState(initialOrders);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [saving, setSaving] = useState(false);
  const [staffSaving, setStaffSaving] = useState(false);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [operationalStatus, setOperationalStatus] = useState(vendor.operational_status ?? "open");
  const [busyBufferMinutes, setBusyBufferMinutes] = useState(vendor.busy_buffer_minutes ?? 0);
  const [autoAcceptOrders, setAutoAcceptOrders] = useState(vendor.auto_accept_orders ?? false);
  const [emergencyCalloutActive, setEmergencyCalloutActive] = useState(vendor.emergency_callout_active ?? false);
  const [bookings, setBookings] = useState<ServiceBookingRow[]>([]);
  const [specialists, setSpecialists] = useState<SpecialistRow[]>([]);
  const [promotions, setPromotions] = useState<PromotionRow[]>([]);
  const [vendorLedger, setVendorLedger] = useState<VendorLedgerRow[]>([]);
  const [payoutRequests, setPayoutRequests] = useState<VendorPayoutRequest[]>([]);
  const [payoutAvailableMinor, setPayoutAvailableMinor] = useState(0);
  const [payoutAmountRand, setPayoutAmountRand] = useState("");
  const [payoutSpeed, setPayoutSpeed] = useState<
    "nedbank_eft_batch" | "interbank_eft_batch" | "instant_payshap_rtc" | "instant_ozow_stitch" | "restock_float_credit"
  >("nedbank_eft_batch");
  const [payoutSchedule, setPayoutSchedule] = useState<"weekly" | "48h">(vendor.payout_schedule ?? "weekly");
  const [payoutScheduleSaving, setPayoutScheduleSaving] = useState(false);
  const [auditLogs, setAuditLogs] = useState<Array<{ id: string; action: string; actor_role: string; created_at: string }>>([]);
  const [bankDetails, setBankDetails] = useState<VendorBankDetails>({
    bankName: "", accountHolder: "", accountNumber: "", branchCode: "", accountType: "cheque",
  });
  const [bookingPins, setBookingPins] = useState<Record<string, string>>({});
  const [bookingSaving, setBookingSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [newOrder, setNewOrder] = useState<VendorOrderRow | null>(null);
  const [newOrderError, setNewOrderError] = useState("");

  const canCatalog = role === "owner" || role === "manager" || role === "catalog_clerk";
  const canViewOrders = role === "owner" || role === "manager" || role === "cashier_orders" || role === "dispatch_handoff";
  const canUpdateOrders = role === "owner" || role === "manager" || role === "cashier_orders";
  const canSeePayouts = role === "owner";

  async function saveSettings(updates: {
    operationalStatus?: "open" | "paused" | "closed";
    busyBufferMinutes?: number;
    autoAcceptOrders?: boolean;
    emergencyCalloutActive?: boolean;
  }) {
    setSettingsSaving(true);
    setMessage("");
    try {
      const response = await fetch("/api/vendor/settings", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(updates),
      });
      if (!response.ok) throw new Error("Store settings could not be saved.");
      if (updates.operationalStatus !== undefined) setOperationalStatus(updates.operationalStatus);
      if (updates.busyBufferMinutes !== undefined) setBusyBufferMinutes(updates.busyBufferMinutes);
      if (updates.autoAcceptOrders !== undefined) setAutoAcceptOrders(updates.autoAcceptOrders);
      if (updates.emergencyCalloutActive !== undefined) setEmergencyCalloutActive(updates.emergencyCalloutActive);
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Store settings could not be saved.");
    } finally {
      setSettingsSaving(false);
    }
  }

  async function savePayoutSchedule(schedule: "weekly" | "48h") {
    setPayoutScheduleSaving(true);
    setMessage("");
    try {
      const response = await fetch("/api/vendor/payout-schedule", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ payoutSchedule: schedule }),
      });
      const payload = await response.json() as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Payout schedule could not be saved.");
      setPayoutSchedule(schedule);
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Payout schedule could not be saved.");
    } finally {
      setPayoutScheduleSaving(false);
    }
  }

  useEffect(() => {
    const controller=new AbortController();
    void fetch("/api/taxonomy/categories",{cache:"no-store",signal:controller.signal})
      .then(async(response)=>response.ok?response.json():[])
      .then((payload:unknown)=>{
        if(Array.isArray(payload)) setDepartments(payload.filter((row):row is {id:string;slug:string;name:string;parent_id:string|null} =>
          typeof row==="object"&&row!==null&&"id" in row&&typeof row.id==="string"
          &&"slug" in row&&typeof row.slug==="string"
          &&"name" in row&&typeof row.name==="string"
          &&"parent_id" in row&&(typeof row.parent_id==="string"||row.parent_id===null)
          &&"is_department" in row&&row.is_department===true));
      })
      .catch(()=>setDepartments([]));
    return()=>controller.abort();
  },[]);

  useEffect(() => {
    if (canViewOrders) {
      void fetch("/api/vendor/orders").then(async (response) => {
        if (!response.ok) throw new Error("Order queue could not be loaded.");
        const payload = await response.json() as { orders: Array<{
          vendor_order_id: string; order_id: string; order_status: string; workflow_status: string;
          created_at: string; items: Array<{ name: string; quantity: number; grossMinor?: number; commissionMinor?: number; netMinor?: number; vehicleClass?: string }> ;
        }> };
        const previous = new Map(initialOrders.map((order) => [order.id, order]));
        const queue = payload.orders.map((order) => ({
          id: order.order_id,
          vendorOrderId: order.vendor_order_id,
          status: order.order_status,
          workflowStatus: order.workflow_status,
          created_at: order.created_at,
          vendor_share_minor: previous.get(order.order_id)?.vendor_share_minor ?? 0,
          commission_minor: previous.get(order.order_id)?.commission_minor ?? 0,
          items: order.items ?? [],
        }));
        const queueIds = new Set(queue.map((order) => order.id));
        setOrders([...queue, ...initialOrders.filter((order) => !queueIds.has(order.id))]);
      }).catch((reason: unknown) => setMessage(reason instanceof Error ? reason.message : "Order queue could not be loaded."));
    }
    if (isOwner) {
      void fetch("/api/vendor/staff").then(async (response) => {
        if (!response.ok) throw new Error("Staff roster could not be loaded.");
        const payload = await response.json() as { staff: StaffMember[] };
        setStaff(payload.staff);
      }).catch((reason: unknown) => setMessage(reason instanceof Error ? reason.message : "Staff roster could not be loaded."));
    }
    if (vendor.vendor_type !== "retail") {
      void fetch("/api/vendor/bookings").then(async (response) => {
        if (!response.ok) throw new Error("Service bookings could not be loaded.");
        const payload = await response.json() as { bookings: ServiceBookingRow[] };
        setBookings(payload.bookings);
      }).catch((reason: unknown) => setMessage(reason instanceof Error ? reason.message : "Service bookings could not be loaded."));
      if (role === "owner" || role === "manager" || role === "technician") {
        void fetch("/api/vendor/specialists").then(async (response) => {
          if (!response.ok) throw new Error("Specialists could not be loaded.");
          const payload = await response.json() as { specialists: SpecialistRow[] };
          setSpecialists(payload.specialists);
        }).catch((reason: unknown) => setMessage(reason instanceof Error ? reason.message : "Specialists could not be loaded."));
      }
    }
    if (role === "owner" || role === "manager" || role === "catalog_clerk") {
      void fetch("/api/vendor/promotions").then(async (response) => {
        if (!response.ok) throw new Error("Promotions could not be loaded.");
        const payload = await response.json() as { promotions: PromotionRow[] };
        setPromotions(payload.promotions);
      }).catch((reason: unknown) => setMessage(reason instanceof Error ? reason.message : "Promotions could not be loaded."));
    }
    if (isOwner) {
      void fetch("/api/vendor/payouts").then(async (response) => {
        if (!response.ok) throw new Error("Payout ledger could not be loaded.");
        const payload = await response.json() as {
          ledger: VendorLedgerRow[];
          audit: typeof auditLogs;
          payoutRequests: VendorPayoutRequest[];
          availableMinor: number;
        };
        setVendorLedger(payload.ledger);
        setAuditLogs(payload.audit);
        setPayoutRequests(payload.payoutRequests);
        setPayoutAvailableMinor(payload.availableMinor);
      }).catch((reason: unknown) => setMessage(reason instanceof Error ? reason.message : "Payout ledger could not be loaded."));
      void fetch("/api/vendor/payouts?bank=1").then(async (response) => {
        if (!response.ok) throw new Error("Payout bank details could not be loaded.");
        const payload = await response.json() as { bankDetails?: VendorBankDetails };
        if (payload.bankDetails) setBankDetails(payload.bankDetails);
      }).catch((reason: unknown) => setMessage(reason instanceof Error ? reason.message : "Payout bank details could not be loaded."));
    }
  }, [canViewOrders, initialOrders, isOwner, role, vendor.vendor_type]);

  useEffect(() => {
    if (!canViewOrders) return;
    const supabase = createSupabaseBrowserClient();
    const channel = supabase.channel(`vendor-orders-${vendor.id}`)
      .on("postgres_changes", {
        event: "*",
        schema: "public",
        table: "order_vendors",
        filter: `vendor_id=eq.${vendor.id}`,
      }, () => {
        void fetch("/api/vendor/orders").then(async (response) => {
          const payload = await response.json() as { orders?: Array<{
            vendor_order_id: string;
            order_id: string;
            order_status: string;
            workflow_status: string;
            created_at: string;
            items: Array<{ name: string; quantity: number; grossMinor?: number; commissionMinor?: number; netMinor?: number; vehicleClass?: string }>;
            vehicle_class?: string;
          }> };
          if (!response.ok || !payload.orders?.length) return;
          const paid = payload.orders.find((order) => order.order_status === "ready_for_dispatch");
          if (!paid) return;
          const grossMinor = (paid.items ?? []).reduce((sum, item) => sum + (item.grossMinor ?? 0), 0);
          const markupMinor = (paid.items ?? []).reduce((sum, item) => sum + (item.commissionMinor ?? 0), 0);
          const netMinor = grossMinor;
          const alert: VendorOrderRow = {
            id: paid.order_id,
            vendorOrderId: paid.vendor_order_id,
            status: paid.order_status,
            workflowStatus: paid.workflow_status,
            created_at: paid.created_at,
            vendor_share_minor: grossMinor,
            commission_minor: markupMinor,
            items: paid.items,
            grossMinor,
            markupMinor,
            netMinor,
            ...(paid.vehicle_class || paid.items[0]?.vehicleClass
              ? { vehicleClass: paid.vehicle_class ?? paid.items[0]?.vehicleClass ?? "bicycle" }
              : {}),
          };
          setNewOrder(alert);
          try {
            const context = new AudioContext();
            const oscillator = context.createOscillator();
            const gain = context.createGain();
            oscillator.frequency.value = 880;
            gain.gain.value = 0.08;
            oscillator.connect(gain);
            gain.connect(context.destination);
            oscillator.start();
            window.setTimeout(() => { oscillator.stop(); void context.close(); }, 700);
          } catch {}
        }).catch(() => undefined);
      })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [canViewOrders, vendor.id]);

  async function submitItem(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setMessage("");
    const form = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/vendor/catalog", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: form.get("name"),
          description: String(form.get("description") ?? "").trim() || null,
          imageUrl: String(form.get("imageUrl") ?? "").trim() || null,
          imageUrls: [2, 3, 4, 5].map((index) => String(form.get(`imageUrl${index}`) ?? "").trim()).filter(Boolean).slice(0, 4),
          category: form.get("category"),
          departmentId: String(form.get("departmentId") ?? "").trim() || null,
          departmentId: String(form.get("departmentId") ?? "").trim() || null,
          itemType: form.get("itemType"),
          volumeL: Number(form.get("volumeL")),
          priceMinor: Math.round(Number(form.get("priceRand")) * 100),
          stockQty: String(form.get("stockQty") ?? "").trim() === "" ? null : Number(form.get("stockQty")),
          lowStockThreshold: Number(form.get("lowStockThreshold") ?? 5),
          isFeatured: form.get("isFeatured") === "on",
          materialsIncluded: form.get("materialsIncluded") === "on",
          requiresCustomQuote: form.get("requiresCustomQuote") === "on",
          prepTimeMinutes: Number(form.get("prepTimeMinutes")),
          requiredVehicleTier: form.get("requiredVehicleTier"),
          requiresBuyerCollection: form.get("requiresBuyerCollection") === "on",
          collectionType: form.get("collectionType"),
          preparationState: form.get("preparationState") || null,
          livestockClass: form.get("livestockClass") || null,
          itemWeightKg: String(form.get("itemWeightKg") ?? "").trim() === "" ? null : Number(form.get("itemWeightKg")),
          isFuelBundle: form.get("isFuelBundle") === "on",
        }),
      });
      if (!response.ok) throw new Error("Could not save this catalog item.");
      window.location.reload();
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Could not save this catalog item.");
    } finally {
      setSaving(false);
    }
  }

  async function updateItem(item: VendorCatalogItem, isAvailable: boolean) {
    const response = await fetch("/api/vendor/catalog", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: item.id, isAvailable }),
    });
    if (!response.ok) {
      setMessage("Catalog availability was not updated.");
      return;
    }
    setItems((current) => current.map((entry) => entry.id === item.id ? { ...entry, is_available: isAvailable } : entry));
  }

  async function editItem(event: React.FormEvent<HTMLFormElement>, item: VendorCatalogItem) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const updates = {
      id: item.id,
      name: form.get("name"),
      imageUrl: String(form.get("imageUrl") ?? "").trim() || null,
      imageUrls: [2, 3, 4, 5].map((index) => String(form.get(`imageUrl${index}`) ?? "").trim()).filter(Boolean).slice(0, 4),
      category: form.get("category"),
      priceMinor: Math.round(Number(form.get("priceRand")) * 100),
      stockQty: String(form.get("stockQty") ?? "").trim() === "" ? null : Number(form.get("stockQty")),
      lowStockThreshold: Number(form.get("lowStockThreshold") ?? 5),
      isFeatured: form.get("isFeatured") === "on",
      ...(item.item_type === "service" && {
        materialsIncluded: form.get("materialsIncluded") === "on",
        requiresCustomQuote: form.get("requiresCustomQuote") === "on",
      }),
      prepTimeMinutes: Number(form.get("prepTimeMinutes")),
      requiredVehicleTier: form.get("requiredVehicleTier"),
      requiresBuyerCollection: form.get("requiresBuyerCollection") === "on",
      collectionType: form.get("collectionType"),
      preparationState: form.get("preparationState") || null,
      livestockClass: form.get("livestockClass") || null,
      itemWeightKg: String(form.get("itemWeightKg") ?? "").trim() === "" ? null : Number(form.get("itemWeightKg")),
      isFuelBundle: form.get("isFuelBundle") === "on",
    };
    const response = await fetch("/api/vendor/catalog", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(updates),
    });
    if (!response.ok) {
      setMessage(`Could not update ${item.name}.`);
      return;
    }
    setItems((current) => current.map((entry) => entry.id === item.id ? {
      ...entry,
      name: String(updates.name),
      image_url: updates.imageUrl,
      image_urls: updates.imageUrls,
      department_id: updates.departmentId,
      category: String(updates.category),
      price_minor: updates.priceMinor,
      stock_qty: updates.stockQty,
      low_stock_threshold: updates.lowStockThreshold,
      is_featured: updates.isFeatured,
      ...(item.item_type === "service" && {
        materials_included: updates.materialsIncluded,
        requires_custom_quote: updates.requiresCustomQuote,
      }),
      prep_time_minutes: updates.prepTimeMinutes,
      requires_buyer_collection: updates.requiresBuyerCollection,
      collection_type: updates.collectionType === "empties" || updates.collectionType === "crates"
        || updates.collectionType === "gas_cylinder" || updates.collectionType === "none"
        ? updates.collectionType : "none",
      preparation_state: updates.preparationState === "raw_butchery" || updates.preparationState === "hot_shisanyama"
        ? updates.preparationState : null,
      livestock_class: updates.livestockClass === "poultry" || updates.livestockClass === "smallstock"
        || updates.livestockClass === "cattle" ? updates.livestockClass : null,
      item_weight_kg: updates.itemWeightKg,
      is_fuel_bundle: updates.isFuelBundle,
    } : entry));
    setMessage("");
  }

  async function deleteItem(item: VendorCatalogItem) {
    const response = await fetch("/api/vendor/catalog", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: item.id }),
    });
    if (!response.ok) {
      setMessage("Catalog item could not be deleted.");
      return;
    }
    setItems((current) => current.filter((entry) => entry.id !== item.id));
  }

  async function registerStaff(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStaffSaving(true);
    setMessage("");
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    try {
      const response = await fetch("/api/vendor/staff", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          firstName: form.get("firstName"),
          lastName: form.get("lastName"),
          email: form.get("email"),
          role: form.get("role"),
        }),
      });
      const payload = await response.json() as { staff?: StaffMember };
      if (!response.ok || !payload.staff) throw new Error("Worker could not be registered. Check whether this email is already assigned.");
      const registeredStaff = payload.staff;
      setStaff((current) => [registeredStaff, ...current]);
      formElement.reset();
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Worker could not be registered.");
    } finally {
      setStaffSaving(false);
    }
  }

  async function revokeStaff(member: StaffMember) {
    const response = await fetch("/api/vendor/staff", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: member.id }),
    });
    if (!response.ok) {
      setMessage("Worker access could not be revoked.");
      return;
    }
    setStaff((current) => current.map((entry) => entry.id === member.id ? { ...entry, is_active: false } : entry));
  }

  async function updateOrderStage(order: VendorOrderRow, status: "preparing" | "ready_for_pickup") {
    const response = await fetch("/api/vendor/orders", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ vendorOrderId: order.vendorOrderId, status }),
    });
    if (!response.ok) {
      setMessage("Order status could not be updated.");
      return;
    }
    setOrders((current) => current.map((entry) => entry.vendorOrderId === order.vendorOrderId
      ? { ...entry, workflowStatus: status }
      : entry));
  }

  async function updateServiceBooking(bookingId: string, values: Record<string, unknown>) {
      setBookingSaving(true);
      setMessage("");
      try {
        const response = await fetch("/api/vendor/bookings", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ bookingId, ...values }),
        });
        const payload = await response.json() as { booking?: ServiceBookingRow & { id: string }; status?: string; error?: string };
        if (!response.ok) throw new Error(payload.error ?? "Booking could not be updated.");
        if (payload.booking) setBookings((current) => current.map((booking) => booking.id === bookingId ? { ...booking, ...payload.booking } : booking));
        else if (payload.status) setBookings((current) => current.map((booking) => booking.id === bookingId ? { ...booking, status: payload.status! } : booking));
        setBookingPins((current) => ({ ...current, [bookingId]: "" }));
      } catch (reason) {
        setMessage(reason instanceof Error ? reason.message : "Booking could not be updated.");
      } finally {
        setBookingSaving(false);
      }
    }

  async function registerSpecialist(event: React.FormEvent<HTMLFormElement>) {
      event.preventDefault();
      const formElement = event.currentTarget;
      const form = new FormData(formElement);
      const response = await fetch("/api/vendor/specialists", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          resource: "specialist",
          displayName: form.get("displayName"),
          specialty: form.get("specialty"),
          commissionPercent: Number(form.get("commissionPercent")),
        }),
      });
      const payload = await response.json() as { specialist?: SpecialistRow };
      if (!response.ok || !payload.specialist) {
        setMessage("Specialist could not be registered.");
        return;
      }
      setSpecialists((current) => [payload.specialist!, ...current]);
      formElement.reset();
    }

  async function createPromotion(event: React.FormEvent<HTMLFormElement>) {
      event.preventDefault();
      const formElement = event.currentTarget;
      const form = new FormData(formElement);
      const response = await fetch("/api/vendor/promotions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          code: form.get("code"),
          promoType: form.get("promoType"),
          discountValue: Number(form.get("discountValue")),
          minSpendMinor: Math.round(Number(form.get("minSpendRand")) * 100),
        }),
      });
      const payload = await response.json() as { promotion?: PromotionRow };
      if (!response.ok || !payload.promotion) {
        setMessage("Promotion could not be created.");
        return;
      }
      setPromotions((current) => [payload.promotion!, ...current]);
      formElement.reset();
    }

  async function togglePromotion(promotion: PromotionRow) {
      const response = await fetch("/api/vendor/promotions", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ resource: "promotion", id: promotion.id, isActive: !promotion.is_active }),
      });
      if (!response.ok) {
        setMessage("Promotion could not be updated.");
        return;
      }
      setPromotions((current) => current.map((row) => row.id === promotion.id ? { ...row, is_active: !promotion.is_active } : row));
    }

  async function saveBankDetails(event: React.FormEvent<HTMLFormElement>) {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const details: VendorBankDetails = {
        bankName: String(form.get("bankName")),
        accountHolder: String(form.get("accountHolder")),
        accountNumber: String(form.get("accountNumber")),
        branchCode: String(form.get("branchCode")),
        accountType: form.get("accountType") as VendorBankDetails["accountType"],
      };

      const response = await fetch("/api/vendor/payouts", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(details),
      });
      if (!response.ok) {
        setMessage("Payout bank details could not be saved.");
        return;
      }
      setBankDetails(details);
      setMessage("Payout bank details saved.");
    }

  async function requestVendorPayout(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const grossRequestedMinor = Math.round(Number(payoutAmountRand) * 100);
    if (!Number.isSafeInteger(grossRequestedMinor) || grossRequestedMinor < 5000) {
      setMessage("Enter at least R50.00 gross.");
      return;
    }
    const response = await fetch("/api/vendor/payouts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ grossRequestedMinor, payoutSpeed }),
    });
    const payload = await response.json() as { payoutRequest?: VendorPayoutRequest; error?: string };
    if (!response.ok || !payload.payoutRequest) {
      setMessage(payload.error ?? "Payout request could not be submitted.");
      return;
    }
    setPayoutRequests((current) => [payload.payoutRequest!, ...current]);
    setPayoutAvailableMinor((current) => Math.max(0, current - grossRequestedMinor));
    setPayoutAmountRand("");
    setMessage("Payout request submitted for admin settlement.");
  }

  async function saveStorePolicies(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const amountMinor = (name: string) => Math.round(Number(form.get(name)) * 100);
    const optionalText = (name: string) => String(form.get(name) ?? "").trim() || null;
    const updates = {
      bio: optionalText("bio"),
      tagline: optionalText("tagline"),
      landmarkDirections: optionalText("landmarkDirections"),
      minOrderMinor: amountMinor("minOrderRand"),
      fulfillmentMode: form.get("fulfillmentMode"),
      packagingFeeMinor: amountMinor("packagingFeeRand"),
      vatRegistered: form.get("vatRegistered") === "on",
      vatNumber: optionalText("vatNumber"),
      ...(vendor.vendor_type !== "retail" && {
        serviceDeliveryMode: form.get("serviceDeliveryMode"),
        houseCallRadiusKm: Number(form.get("houseCallRadiusKm")),
        houseCallFreeKm: Number(form.get("houseCallFreeKm")),
        houseCallRatePerKmMinor: amountMinor("houseCallRateRand"),
        emergencySurchargeMinor: amountMinor("emergencySurchargeRand"),
        slotIntervalMinutes: Number(form.get("slotIntervalMinutes")),
        turnaroundBufferMinutes: Number(form.get("turnaroundBufferMinutes")),
        simultaneousCapacity: Number(form.get("simultaneousCapacity")),
        minLeadTimeHours: Number(form.get("minLeadTimeHours")),
        maxAdvanceDays: Number(form.get("maxAdvanceDays")),
        depositPercent: Number(form.get("depositPercent")),
        cancellationCutoffHours: Number(form.get("cancellationCutoffHours")),
        noshowGraceMinutes: Number(form.get("noshowGraceMinutes")),
        redoGuaranteeHours: Number(form.get("redoGuaranteeHours")),
      }),
    };
    setSettingsSaving(true);
    setMessage("");
    try {
      const response = await fetch("/api/vendor/settings", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(updates),
      });
      if (!response.ok) throw new Error("Store policies could not be saved.");
      window.location.reload();
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Store policies could not be saved.");
    } finally {
      setSettingsSaving(false);
    }
  }

  const unlocked = orders.filter((order) => order.status === "completed").reduce((sum, order) => sum + order.vendor_share_minor, 0);
  const pending = orders.filter((order) => order.status !== "completed" && order.status !== "cancelled").reduce((sum, order) => sum + order.vendor_share_minor, 0);

  return <div className="portal-grid vendor-dashboard-grid">
    {newOrder && <div className="vendor-order-alert-backdrop" role="presentation" onClick={() => setNewOrder(null)}>
      <section className="vendor-order-alert" role="dialog" aria-modal="true" aria-label="New multi-node order"
        onClick={(event) => event.stopPropagation()}>
        <p className="admin-eyebrow">NEW MULTI-NODE ORDER</p>
        <h2>Paid order ready</h2>
        <div className="vendor-order-badges">
          <span>PICKUP STOP 01</span>
          {newOrder.items.map((item) => <span key={`${newOrder.id}-${item.name}`}>{item.quantity}× {item.name}</span>)}
          <span>{(newOrder.vehicleClass ?? "bicycle").replaceAll("_", "-").toUpperCase()}</span>
        </div>
        <div className="vendor-order-totals">
          <div><span>Gross Subtotal</span><strong>{money(newOrder.grossMinor ?? newOrder.vendor_share_minor + newOrder.commission_minor)}</strong></div>
          <div><span>Platform Fee / Markup</span><strong>{money(newOrder.markupMinor ?? newOrder.commission_minor)}</strong></div>
          <div><span>Net Vendor Payout</span><strong>{money(newOrder.netMinor ?? newOrder.vendor_share_minor)}</strong></div>
        </div>
        {newOrderError && <p role="alert">{newOrderError}</p>}
        <button type="button" className="vendor-order-accept" onClick={async () => {
          setNewOrderError("");
          try {
            const response = await fetch("/api/vendor/orders", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ vendorOrderId: newOrder.vendorOrderId, status: "preparing" }),
            });
            const payload = await response.json() as { error?: string };
            if (!response.ok) throw new Error(payload.error ?? "Order could not be accepted.");
            setNewOrder(null);
          } catch (reason) {
            setNewOrderError(reason instanceof Error ? reason.message : "Order could not be accepted.");
          }
        }}>ACCEPT &amp; DISPATCH →</button>
      </section>
    </div>}
    <nav className="vendor-dashboard-nav" aria-label="Vendor workspace sections">
      <a href="#vendor-overview">Overview</a>
      {canSeePayouts && <>
        <a href="#vendor-payout-speed">Payout speed</a>
        <a href="#vendor-payouts">Payouts</a>
      </>}
      {vendor.vendor_type !== "retail" && canViewOrders && <a href="#vendor-bookings">Bookings</a>}
      {vendor.vendor_type !== "retail" && (role === "owner" || role === "manager" || role === "technician")
        && <a href="#vendor-specialists">Specialists</a>}
      {(role === "owner" || role === "manager" || role === "catalog_clerk") && <a href="#vendor-staff">Staff</a>}
      {canCatalog && <a href="#vendor-catalog">Catalog</a>}
      {isOwner && <a href="#vendor-promotions">Promotions</a>}
      {canViewOrders && <a href="#vendor-orders">Orders</a>}
    </nav>
    <section className="portal-card" id="vendor-overview">
      <p className="admin-eyebrow">{vendor.vendor_type.toUpperCase()} · {isOwner ? "PARTNER STORE" : "ASSIGNED WORKSPACE"}</p>
      <h1>{vendor.display_name}</h1>
      <p>{vendor.district ?? "District not set"} · Application status: <strong>{vendor.status}</strong></p>
      {!isOwner && <p>Access: <strong>{roleLabels[role as VendorStaffRole]}</strong></p>}
      {vendor.status !== "active" && <p className="portal-notice">Your store is hidden from customers until an administrator approves it.</p>}
      {isOwner && <>
        <p>Payout plan: {vendor.payout_schedule === "48h"
          ? `${PAYOUT_PLANS["48h"].label} · ${PAYOUT_PLANS["48h"].markupBps / 100}% shelf markup`
          : `${PAYOUT_PLANS.weekly.label} · ${PAYOUT_PLANS.weekly.markupBps / 100}% shelf markup`}</p>
        <p>Customer messaging: {vendor.allow_customer_messaging ? "Enabled" : "Disabled"}</p>
      </>}
      {(role === "owner" || role === "manager") && <>
        <div className="portal-form">
          <h2>Store operations</h2>
          <label>Operational status
            <select value={operationalStatus} disabled={settingsSaving} onChange={(event) => {
              const status = event.target.value as "open" | "paused" | "closed";
              void saveSettings({ operationalStatus: status });
            }}>
              <option value="open">Open</option><option value="paused">Paused</option><option value="closed">Closed</option>
            </select>
          </label>
          <div className="portal-row-actions" aria-label="Busy preparation buffer">
            <span>Busy prep buffer: {busyBufferMinutes} minutes</span>
            <button type="button" disabled={settingsSaving} onClick={() => void saveSettings({ busyBufferMinutes: 15 })}>+15m</button>
            <button type="button" disabled={settingsSaving} onClick={() => void saveSettings({ busyBufferMinutes: 30 })}>+30m</button>
            <button type="button" disabled={settingsSaving} onClick={() => void saveSettings({ busyBufferMinutes: 0 })}>Clear</button>
          </div>
          <label><input type="checkbox" checked={autoAcceptOrders} disabled={settingsSaving}
            onChange={(event) => void saveSettings({ autoAcceptOrders: event.target.checked })} /> Auto-accept orders</label>
          {(vendor.vendor_type === "service" || vendor.vendor_type === "hybrid") && <label>
            <input type="checkbox" checked={emergencyCalloutActive} disabled={settingsSaving}
              onChange={(event) => void saveSettings({ emergencyCalloutActive: event.target.checked })} /> Emergency call-outs
          </label>}
        </div>
        <form className="portal-form" onSubmit={(event) => void saveStorePolicies(event)}>
          <h3>Storefront, fulfillment &amp; policies</h3>
          <label>Tagline <input name="tagline" defaultValue={vendor.tagline ?? ""} maxLength={160} /></label>
          <label>Store bio <textarea name="bio" defaultValue={vendor.bio ?? ""} maxLength={4000} /></label>
          <label>Pickup / parking directions <textarea name="landmarkDirections" defaultValue={vendor.landmark_directions ?? ""} maxLength={2000} /></label>
          <label>Minimum order (rand) <input name="minOrderRand" type="number" min="0" step="0.01" defaultValue={((vendor.min_order_minor ?? 0) / 100).toFixed(2)} required /></label>
          <label>Fulfillment mode <select name="fulfillmentMode" defaultValue={vendor.fulfillment_mode ?? "both"}>
            <option value="delivery">Delivery</option><option value="collection">Collection</option><option value="both">Delivery and collection</option>
          </select></label>
          <label>Packaging fee (rand) <input name="packagingFeeRand" type="number" min="0" step="0.01" defaultValue={((vendor.packaging_fee_minor ?? 0) / 100).toFixed(2)} required /></label>
          <label><input name="vatRegistered" type="checkbox" defaultChecked={vendor.vat_registered ?? false} /> VAT registered</label>
          <label>VAT number <input name="vatNumber" defaultValue={vendor.vat_number ?? ""} maxLength={80} /></label>
          {vendor.vendor_type !== "retail" && <>
            <h4>Service coverage &amp; booking policies</h4>
            <label>Service delivery mode <select name="serviceDeliveryMode" defaultValue={vendor.service_delivery_mode ?? "both"}>
              <option value="on_site">On-site</option><option value="house_call">House calls</option><option value="both">Both</option>
            </select></label>
            <label>House-call radius (km) <input name="houseCallRadiusKm" type="number" min="0" max="9999.99" step="0.01" defaultValue={vendor.house_call_radius_km ?? 15} required /></label>
            <label>Free house-call distance (km) <input name="houseCallFreeKm" type="number" min="0" max="9999.99" step="0.01" defaultValue={vendor.house_call_free_km ?? 5} required /></label>
            <label>House-call rate per km (rand) <input name="houseCallRateRand" type="number" min="0" step="0.01" defaultValue={((vendor.house_call_rate_per_km_minor ?? 500) / 100).toFixed(2)} required /></label>
            <label>Emergency surcharge (rand) <input name="emergencySurchargeRand" type="number" min="0" step="0.01" defaultValue={((vendor.emergency_surcharge_minor ?? 0) / 100).toFixed(2)} required /></label>
            <label>Slot interval (minutes) <input name="slotIntervalMinutes" type="number" min="1" max="1440" defaultValue={vendor.slot_interval_minutes ?? 30} required /></label>
            <label>Turnaround buffer (minutes) <input name="turnaroundBufferMinutes" type="number" min="0" max="1440" defaultValue={vendor.turnaround_buffer_minutes ?? 15} required /></label>
            <label>Simultaneous capacity <input name="simultaneousCapacity" type="number" min="1" max="1000" defaultValue={vendor.simultaneous_capacity ?? 1} required /></label>
            <label>Minimum lead time (hours) <input name="minLeadTimeHours" type="number" min="0" max="8760" defaultValue={vendor.min_lead_time_hours ?? 2} required /></label>
            <label>Maximum advance booking (days) <input name="maxAdvanceDays" type="number" min="1" max="3650" defaultValue={vendor.max_advance_days ?? 30} required /></label>
            <label>Deposit percentage <input name="depositPercent" type="number" min="0" max="100" defaultValue={vendor.deposit_percent ?? 0} required /></label>
            <label>Cancellation cutoff (hours) <input name="cancellationCutoffHours" type="number" min="0" max="8760" defaultValue={vendor.cancellation_cutoff_hours ?? 24} required /></label>
            <label>No-show grace (minutes) <input name="noshowGraceMinutes" type="number" min="0" max="1440" defaultValue={vendor.noshow_grace_minutes ?? 15} required /></label>
            <label>Satisfaction guarantee (hours) <input name="redoGuaranteeHours" type="number" min="0" max="8760" defaultValue={vendor.redo_guarantee_hours ?? 0} required /></label>
          </>}
          <button type="submit" disabled={settingsSaving}>{settingsSaving ? "Saving policies…" : "Save storefront policies"}</button>
        </form>
      </>}
    </section>
    {canSeePayouts && <section className="portal-card" id="vendor-payout-speed">
      <h2>Payout Speed &amp; Shelf Markup</h2>
      <div className="portal-row" style={{ flexWrap: "wrap", gap: 12 }}>
        <button type="button" className={payoutSchedule === "weekly" ? "portal-primary" : "portal-secondary"}
          disabled={payoutScheduleSaving} onClick={() => void savePayoutSchedule("weekly")}>
          {PAYOUT_PLANS.weekly.label} · {PAYOUT_PLANS.weekly.markupBps / 100}% markup
        </button>
        <button type="button" className={payoutSchedule === "48h" ? "portal-primary" : "portal-secondary"}
          disabled={payoutScheduleSaving} onClick={() => void savePayoutSchedule("48h")}>
          {PAYOUT_PLANS["48h"].label} · {PAYOUT_PLANS["48h"].markupBps / 100}% markup
        </button>
      </div>
      <p>{payoutSchedule === "weekly"
        ? `Keep ${MERCHANT_PAYOUT_SHARE_BPS / 100}% of your in-store base price · R${(MERCHANT_SUBSCRIPTION_MINOR / 100).toFixed(2)}/month · buyers pay a ${PAYOUT_PLANS.weekly.markupBps / 100}% shelf markup.`
        : `Keep ${MERCHANT_PAYOUT_SHARE_BPS / 100}% of your in-store base price · R${(MERCHANT_SUBSCRIPTION_MINOR / 100).toFixed(2)}/month · buyers pay a ${PAYOUT_PLANS["48h"].markupBps / 100}% shelf markup.`}</p>
      <p className="portal-muted">{MERCHANT_COMMISSION_BPS / 100}% merchant commission is deducted. Schedule changes affect new orders only; existing orders keep their snapshotted markup and payout date.</p>
      <p className="portal-muted">Recipient-paid transfer fees: R2.00 Nedbank EFT · R4.50 Interbank EFT · R7.50 PayShap/RTC · R13.50 Instant.</p>
    </section>}
    {canSeePayouts && <section className="portal-card" id="vendor-payouts">
      <h2>Payout summary</h2>
      <p>Awaiting successful handoff: <strong>R{(pending / 100).toFixed(2)}</strong></p>
      <p>Unlocked by completed orders: <strong>R{(unlocked / 100).toFixed(2)}</strong></p>
      <p>Available for payout request: <strong>R{(payoutAvailableMinor / 100).toFixed(2)}</strong></p>
      <p className="portal-muted">Delivery fees are excluded. This is a ledger summary, not a bank transfer confirmation.</p>
      <a href="/api/vendor/payouts?format=csv">Download payout CSV</a>
      <h3>Order payout ledger</h3>
      {vendorLedger.slice(0, 20).map((row) => <article className="portal-row" key={row.orderId}>
        <span>Order {row.orderId.slice(0, 8)}</span>
        <span>In-store base R{(row.grossMinor / 100).toFixed(2)} · Shelf markup R{(row.commissionMinor / 100).toFixed(2)} · Vendor payout R{(row.netMinor / 100).toFixed(2)}</span>
      </article>)}
      <h3>Owner-only payout bank account</h3>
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
      <form className="portal-form" onSubmit={(event) => void requestVendorPayout(event)}>
        <label>Gross requested (R) <input type="number" min="50" step="0.01"
          value={payoutAmountRand} onChange={(event) => setPayoutAmountRand(event.target.value)} required /></label>
        <label>Payout speed <select value={payoutSpeed} onChange={(event) => {
          const value = event.target.value;
          if (["nedbank_eft_batch","interbank_eft_batch","instant_payshap_rtc","instant_ozow_stitch","restock_float_credit"].includes(value)) {
            setPayoutSpeed(value as typeof payoutSpeed);
          }
        }}>
          <option value="nedbank_eft_batch">Nedbank EFT batch · R2.00</option>
          <option value="interbank_eft_batch">Inter-bank EFT · R4.50</option>
          <option value="instant_payshap_rtc">PayShap / RTC · R7.50</option>
          <option value="instant_ozow_stitch">Instant Ozow / Stitch · R13.50</option>
          <option value="restock_float_credit">Restock float credit · R0.00</option>
        </select></label>
        <p>Net bank transfer equals gross less the selected processing fee.</p>
        <button type="submit">Request payout</button>
      </form>
      <h3>Payout requests</h3>
      {payoutRequests.map((payout) => <p key={payout.id}>
        {payout.status} · Gross R{(Number(payout.gross_requested_minor) / 100).toFixed(2)}
        {" − "}Fee R{(Number(payout.processing_fee_minor) / 100).toFixed(2)}
        {" = "}Net R{(Number(payout.net_disbursed_minor) / 100).toFixed(2)}
      </p>)}
      <h3>Action audit log</h3>
      {auditLogs.slice(0, 20).map((log) => <p key={log.id}>{new Date(log.created_at).toLocaleString()} · {log.actor_role} · {log.action}</p>)}
    </section>}
    {vendor.vendor_type !== "retail" && canViewOrders && <section className="portal-card" id="vendor-bookings">
      <h2>Service bookings &amp; quotes</h2>
      {bookings.length === 0 && <p className="portal-muted">No service bookings yet.</p>}
      {bookings.map((booking) => <article className="portal-order" key={booking.id}>
        <strong>{booking.status} · {booking.booking_mode} · {new Date(booking.scheduled_start).toLocaleString()}</strong>
        <p>Deposit R{(booking.deposit_minor / 100).toFixed(2)} · Current total R{(booking.total_minor / 100).toFixed(2)}</p>
        {typeof booking.intake_answers?.recipientName === "string" && <p>
          {t("store.bookedFor")}: {booking.intake_answers.recipientName}
          {typeof booking.intake_answers.recipientPhone === "string"
            ? ` · ${t("store.recipientPhone")}: ${booking.intake_answers.recipientPhone}` : ""}
        </p>}
        <OrderChatDrawer bookingId={booking.id} whatsappConsent={whatsappConsent} />
        {booking.status === "quote_requested" && <form className="portal-form" onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          void updateServiceBooking(booking.id, { status: "quoted", totalMinor: Math.round(Number(form.get("quoteRand")) * 100) });
        }}>
          <label>Quote amount (rand) <input name="quoteRand" type="number" min="0" step="0.01" required /></label>
          <button type="submit" disabled={bookingSaving}>Send custom quote</button>
        </form>}
        {booking.status === "quoted" && <button type="button" disabled={bookingSaving}
          onClick={() => void updateServiceBooking(booking.id, { status: "confirmed" })}>Confirm quoted booking</button>}
        {["confirmed", "in_progress"].includes(booking.status) && <form className="portal-form" onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const request = String(form.get("changeOrder") ?? "").trim();
          if (request) void updateServiceBooking(booking.id, { changeOrder: { request, requestedAt: new Date().toISOString() } });
        }}>
          <label>Change-order request <textarea name="changeOrder" maxLength={2000} required /></label>
          <button type="submit" disabled={bookingSaving}>Send change-order request</button>
        </form>}
        {["confirmed", "in_progress"].includes(booking.status) && <form className="portal-form" onSubmit={(event) => {
          event.preventDefault();
          const pin = bookingPins[booking.id] ?? "";
          void updateServiceBooking(booking.id, {
            pin,
            pinStage: booking.status === "confirmed" ? "start" : "completion",
          });
        }}>
          <label>{booking.status === "confirmed" ? "Start PIN" : "Completion PIN"}
            <input inputMode="numeric" pattern="[0-9]{4}" maxLength={4} value={bookingPins[booking.id] ?? ""}
              onChange={(event) => setBookingPins((current) => ({ ...current, [booking.id]: event.target.value.replace(/\D/g, "").slice(0, 4) }))} />
          </label>
          <button type="submit" disabled={bookingSaving || (bookingPins[booking.id] ?? "").length !== 4}>
            Verify {booking.status === "confirmed" ? "start" : "completion"} PIN
          </button>
        </form>}
        {["requested", "quote_requested", "quoted", "confirmed"].includes(booking.status)
          && <button type="button" disabled={bookingSaving} onClick={() => void updateServiceBooking(booking.id, { status: "cancelled" })}>Cancel booking</button>}
        {booking.status === "completed" && <span className="portal-muted">Service complete</span>}
      </article>)}
    </section>}
    {vendor.vendor_type !== "retail" && (role === "owner" || role === "manager" || role === "technician") && <section className="portal-card" id="vendor-specialists">
      <h2>Specialists &amp; blockout calendar</h2>
      {specialists.map((specialist) => <article className="portal-row" key={specialist.id}>
        <span>{specialist.display_name} · {specialist.specialty} · {specialist.commission_percent}% split</span>
      </article>)}
      <form className="portal-form" onSubmit={(event) => void registerSpecialist(event)}>
        <h3>Add specialist</h3>
        <label>Name <input name="displayName" required maxLength={160} /></label>
        <label>Specialty <input name="specialty" required maxLength={160} /></label>
        <label>Commission percent <input name="commissionPercent" type="number" min="0" max="100" step="0.01" defaultValue="0" required /></label>
        <button type="submit">Add specialist</button>
      </form>
      <form className="portal-form" onSubmit={async (event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const response = await fetch("/api/vendor/specialists", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            resource: "blockout",
            specialistId: String(form.get("specialistId") ?? "") || null,
            startsAt: new Date(String(form.get("startsAt"))).toISOString(),
            endsAt: new Date(String(form.get("endsAt"))).toISOString(),
            reason: form.get("reason"),
          }),
        });
        if (!response.ok) setMessage("Calendar blockout could not be saved.");
        else setMessage("Calendar blockout saved.");
      }}>
        <h3>Block time / load-shedding window</h3>
        <label>Specialist
          <select name="specialistId"><option value="">All specialists</option>{specialists.map((specialist) => <option key={specialist.id} value={specialist.id}>{specialist.display_name}</option>)}</select>
        </label>
        <label>Starts <input name="startsAt" type="datetime-local" required /></label>
        <label>Ends <input name="endsAt" type="datetime-local" required /></label>
        <label>Reason <input name="reason" maxLength={500} /></label>
        <button type="submit">Save blockout</button>
      </form>
    </section>}
    {(role === "owner" || role === "manager" || role === "catalog_clerk") && <section className="portal-card" id="vendor-staff">
      <h2>Promotions</h2>
      {promotions.map((promotion) => <article className="portal-row" key={promotion.id}>
        <span>{promotion.code} · {promotion.promo_type} · {promotion.discount_value} · {promotion.is_active ? "Active" : "Paused"}</span>
        <button type="button" onClick={() => void togglePromotion(promotion)}>{promotion.is_active ? "Pause" : "Activate"}</button>
      </article>)}
      <form className="portal-form" onSubmit={(event) => void createPromotion(event)}>
        <label>Promo code <input name="code" required maxLength={80} /></label>
        <label>Type <select name="promoType"><option value="percentage">Percent</option><option value="fixed">Fixed minor units</option><option value="bundle">Bundle</option></select></label>
        <label>Discount value <input name="discountValue" type="number" min="0" required /></label>
        <label>Minimum spend (rand) <input name="minSpendRand" type="number" min="0" step="0.01" defaultValue="0" required /></label>
        <button type="submit">Create promotion</button>
      </form>
    </section>}
    {canCatalog && <section className="portal-card" id="vendor-catalog">
      <h2>{vendor.vendor_type === "service" ? "Services" : vendor.vendor_type === "hybrid" ? "Products & services" : "Catalog"}</h2>
      {message && <p className="portal-error" role="alert">{message}</p>}
      {items.length === 0 && <p className="portal-muted">No products or services yet.</p>}
      {items.map((item) => <article className="portal-row" key={item.id}>
        <ProductImage imageUrl={item.image_url} name={item.name} category={item.category} className="vendor-product-image" />
        <div className="vendor-catalog-entry">
          <strong>{item.name}</strong><p>{item.category} · {item.item_type} · R{(item.price_minor / 100).toFixed(2)} · {item.prep_time_minutes} min</p>
          <form className="vendor-catalog-edit" onSubmit={(event) => void editItem(event, item)}>
            <label>Name <input name="name" defaultValue={item.name} maxLength={200} required /></label>
            <label>Category <input name="category" defaultValue={item.category} maxLength={80} required /></label>
            <label>Department <select name="departmentId" defaultValue={item.department_id ?? ""}>
              <option value="">No department</option>
              {departments.map((department)=><option key={department.id} value={department.id}>{department.name}</option>)}
            </select></label>
            <label>Livestock class <select name="livestockClass" defaultValue={item.livestock_class ?? ""}>
              <option value="">Not livestock</option><option value="poultry">Chickens / poultry</option>
              <option value="smallstock">Goats / sheep / pigs</option><option value="cattle">Cattle (truck only)</option>
            </select></label>
            <label>Braai preparation <select name="preparationState" defaultValue={item.preparation_state ?? ""}>
              <option value="">Not braai meat</option><option value="raw_butchery">Raw butchery</option>
              <option value="hot_shisanyama">Hot shisanyama</option>
            </select></label>
            <label>Item weight (kg) <input name="itemWeightKg" type="number" min="0" max="100000" step="0.1" defaultValue={item.item_weight_kg ?? ""} /></label>
            <label><input name="isFuelBundle" type="checkbox" defaultChecked={item.is_fuel_bundle ?? false} /> Charcoal / wood bundle</label>
            <label><input name="requiresBuyerCollection" type="checkbox" defaultChecked={item.requires_buyer_collection ?? false} /> Collect returnable items from buyer</label>
            <label>Collection type <select name="collectionType" defaultValue={item.collection_type ?? "none"}>
              <option value="none">None</option><option value="empties">Bottles / empties</option>
              <option value="crates">Crates / cases</option><option value="gas_cylinder">Gas cylinder</option>
            </select></label>
            <label>Image URL <input name="imageUrl" type="url" defaultValue={item.image_url ?? ""} maxLength={2048} /></label>
            {[2, 3, 4, 5].map((index) => <label key={index}>Additional image {index - 1} <input name={`imageUrl${index}`} type="url" defaultValue={item.image_urls?.[index - 2] ?? ""} maxLength={2048} /></label>)}
            <label>Price (rand) <input name="priceRand" type="number" min="0" step="0.01" defaultValue={(item.price_minor / 100).toFixed(2)} required /></label>
            <label>Required vehicle tier <select name="requiredVehicleTier" defaultValue={item.required_vehicle_tier ?? "any"}>
              <option value="any">Any</option><option value="car">Car or larger</option>
              <option value="bakkie">Bakkie or truck</option><option value="truck">Truck only</option>
            </select></label>
              <label>Stock quantity <input name="stockQty" type="number" min="0" defaultValue={item.stock_qty ?? ""} placeholder="Unlimited" /></label>
              <label>Low-stock alert <input name="lowStockThreshold" type="number" min="0" defaultValue={item.low_stock_threshold ?? 5} /></label>
              <label><input name="isFeatured" type="checkbox" defaultChecked={item.is_featured ?? false} /> Featured</label>
              {item.item_type === "service" && <>
                <label><input name="materialsIncluded" type="checkbox" defaultChecked={item.materials_included ?? true} /> Materials included</label>
                <label><input name="requiresCustomQuote" type="checkbox" defaultChecked={item.requires_custom_quote ?? false} /> Requires a custom quote</label>
              </>}
              <input type="hidden" name="prepTimeMinutes" value={item.prep_time_minutes} />
            <button type="submit">Save changes</button>
          </form>
          <div className="portal-row-actions">
            <button type="button" onClick={() => void updateItem(item, !item.is_available)}>{item.is_available ? "Mark unavailable" : "Mark available"}</button>
            <button type="button" onClick={() => void deleteItem(item)}>Delete</button>
          </div>
        </div>
      </article>)}
      <form className="portal-form" onSubmit={(event) => void submitItem(event)}>
        <h3>{vendor.vendor_type === "service" ? "Add a service" : "Add product or service"}</h3>
        <label>Name <input name="name" maxLength={200} required /></label>
        <label>Description <textarea name="description" maxLength={2000} /></label>
        <label>Image URL <input name="imageUrl" type="url" maxLength={2048} placeholder="https://…" /></label>
        {[2, 3, 4, 5].map((index) => <label key={index}>Additional image {index - 1} <input name={`imageUrl${index}`} type="url" maxLength={2048} placeholder="https://…" /></label>)}
        <label>Category <select name="category" defaultValue="kotas" required>
          {MARKETPLACE_CATEGORIES.map((category) => <option key={category} value={category}>{category.replaceAll("_", " ")}</option>)}
          <option value="General">General</option>
        </select></label>
        <label>Department <select name="departmentId" defaultValue="">
          <option value="">No department</option>
          {departments.map((department)=><option key={department.id} value={department.id}>{department.name}</option>)}
        </select></label>
        <label>Livestock class <select name="livestockClass" defaultValue="">
          <option value="">Not livestock</option><option value="poultry">Chickens / poultry</option>
          <option value="smallstock">Goats / sheep / pigs</option><option value="cattle">Cattle (truck only)</option>
        </select></label>
        <label>Braai preparation <select name="preparationState" defaultValue="">
          <option value="">Not braai meat</option><option value="raw_butchery">Raw butchery</option>
          <option value="hot_shisanyama">Hot shisanyama</option>
        </select></label>
        <label>Item weight (kg) <input name="itemWeightKg" type="number" min="0" max="100000" step="0.1" /></label>
        <label><input name="isFuelBundle" type="checkbox" /> Charcoal / wood bundle</label>
        <label><input name="requiresBuyerCollection" type="checkbox" /> Collect returnable items from buyer</label>
        <label>Collection type <select name="collectionType" defaultValue="none">
          <option value="none">None</option><option value="empties">Bottles / empties</option>
          <option value="crates">Crates / cases</option><option value="gas_cylinder">Gas cylinder</option>
        </select></label>
        <label>Type <select name="itemType" defaultValue={vendor.vendor_type === "service" ? "service" : "product"} disabled={vendor.vendor_type === "retail"} onChange={(event) => {
          const volume = event.currentTarget.form?.elements.namedItem("volumeL");
          if (volume instanceof HTMLInputElement) volume.value = event.target.value === "service" ? "0" : "1";
        }}><option value="product">Product</option><option value="service">Service</option></select></label>
        <label>Volume (litres; 0 for services) <input name="volumeL" type="number" min="0" max="100000" defaultValue={vendor.vendor_type === "service" ? "0" : "1"} required /></label>
        <label>Price (rand) <input name="priceRand" type="number" min="0" step="0.01" required /></label>
        <label>Preparation time (minutes) <input name="prepTimeMinutes" type="number" min="0" max="1440" defaultValue="0" required /></label>
        <label>Required vehicle tier <select name="requiredVehicleTier" defaultValue="any">
          <option value="any">Any</option><option value="car">Car or larger</option>
          <option value="bakkie">Bakkie or truck</option><option value="truck">Truck only</option>
        </select></label>
        <label>Stock quantity <input name="stockQty" type="number" min="0" placeholder="Unlimited" /></label>
        <label>Low-stock alert threshold <input name="lowStockThreshold" type="number" min="0" defaultValue="5" /></label>
        <label><input name="isFeatured" type="checkbox" /> Feature this item</label>
        <label><input name="materialsIncluded" type="checkbox" defaultChecked /> Materials included (services)</label>
        <label><input name="requiresCustomQuote" type="checkbox" /> Requires a custom quote</label>
        <button className="portal-primary" disabled={saving}>{saving ? "Saving…" : "Add to catalog"}</button>
      </form>
    </section>}
    {isOwner && <section className="portal-card" id="vendor-promotions">
      <h2>Staff &amp; Workers</h2>
      <p className="portal-muted">Registered workers sign in with their assigned email at <a href="/login?next=%2Fvendor">/login</a>. Their access is limited to the assigned role.</p>
      {staff.map((member) => <article className="portal-row" key={member.id}>
        <div><strong>{member.first_name} {member.last_name}</strong><p>{member.email} · {roleLabels[member.staff_role]}</p></div>
        {member.is_active
          ? <button type="button" onClick={() => void revokeStaff(member)}>Revoke access</button>
          : <span className="portal-muted">Access revoked</span>}
      </article>)}
      <form className="portal-form" onSubmit={(event) => void registerStaff(event)}>
        <h3>Register a worker</h3>
        <label>First name <input name="firstName" autoComplete="given-name" maxLength={80} required /></label>
        <label>Last name <input name="lastName" autoComplete="family-name" maxLength={80} required /></label>
        <label>Email <input name="email" type="email" autoComplete="email" maxLength={254} required /></label>
        <label>Assigned role <select name="role" required>{staffRoles.map((item) => <option value={item.value} key={item.value}>{item.label}</option>)}</select></label>
        <button className="portal-primary" disabled={staffSaving}>{staffSaving ? "Registering…" : "Register worker"}</button>
      </form>
    </section>}
    {canViewOrders && <section className="portal-card" id="vendor-orders">
      <h2>{role === "dispatch_handoff" ? "Ready for dispatch" : "Incoming order queue"}</h2>
      {message && <p className="portal-error" role="alert">{message}</p>}
      {orders.length === 0 ? <p className="portal-muted">No vendor orders yet.</p> : orders.map((order) =>
        <article className="portal-row" key={order.vendorOrderId || order.id}>
          <div>
            <strong>Order {order.id.slice(0, 8)} · {order.workflowStatus || order.status}</strong>
            {order.is_reverse_trip && <p className="reverse-trip-badge">
              {t("checkout.reverseBadge")}
              {order.collection_notes && <span>{order.collection_notes}</span>}
            </p>}
            {order.items.length > 0 && <p>{order.items.map((item) => `${item.quantity} × ${item.name}`).join(", ")}</p>}
          </div>
          {canSeePayouts && <div>
            <strong>Net R{(order.vendor_share_minor / 100).toFixed(2)}</strong>
            {order.vendor_payout_due_at && <p>Payout due {new Date(order.vendor_payout_due_at).toLocaleString("en-ZA")}</p>}
          </div>}
          {canUpdateOrders && order.status !== "completed" && order.status !== "cancelled" && (
            <div className="portal-row-actions">
              {order.workflowStatus === "received" && <button type="button" onClick={() => void updateOrderStage(order, "preparing")}>Accept / prepare</button>}
              {order.workflowStatus === "preparing" && <button type="button" onClick={() => void updateOrderStage(order, "ready_for_pickup")}>Ready for pickup</button>}
            </div>
          )}
          <OrderChatDrawer orderId={order.id} channels={["buyer_vendor", "vendor_driver"]}
            whatsappConsent={whatsappConsent} />
        </article>)}
    </section>}
  </div>;
}

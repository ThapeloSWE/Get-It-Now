import { getDriverContext, isResponse } from "../../../../lib/server/portal-access.ts";

export const dynamic = "force-dynamic";
const noStore = { "cache-control": "no-store" };

export async function GET(): Promise<Response> {
  try {
    const context = await getDriverContext();
    if (isResponse(context)) return context;
    const [{ data: offers, error: offersError }, { data: orders, error: ordersError }] = await Promise.all([
      context.supabase.from("dispatch_offers").select("id,order_id,expires_at")
        .eq("driver_id", context.userId).eq("status", "offered")
        .gt("expires_at", new Date().toISOString()).order("expires_at", { ascending: true }).limit(20),
      context.supabase.from("orders")
        .select("id,status,created_at,is_reverse_trip,buyer_collection_status,buyer_collection_delivered_vendor_ids,collection_notes,order_vendors(vendor_id,order_items(category_snapshot,requires_buyer_collection))")
        .eq("assigned_driver_id", context.userId).in("status", ["assigned", "in_progress"])
        .order("created_at", { ascending: false }).limit(50),
    ]);
    if (offersError || ordersError) {
      return Response.json({ error: "driver_dispatch_unavailable" }, { status: 503, headers: noStore });
    }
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
    return Response.json({ offers: offers ?? [], orders: deliveryOrders }, { headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

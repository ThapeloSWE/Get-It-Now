import { getBuyerContext, isResponse } from "../../../../lib/server/portal-access.ts";

export const dynamic = "force-dynamic";
const noStore = { "cache-control": "no-store" };

export async function GET(): Promise<Response> {
  try {
    const context = await getBuyerContext();
    if (isResponse(context)) return context;
    const { data: bookings, error: bookingsError } = await context.supabase.from("service_bookings")
      .select("id,vendor_id,catalog_item_id,booking_mode,scheduled_start,scheduled_end,status,deposit_minor,total_minor,intake_answers")
      .eq("buyer_id", context.userId)
      .order("scheduled_start", { ascending: false })
      .limit(100);
    if (bookingsError) return Response.json({ error: "bookings_unavailable" }, { status: 503, headers: noStore });

    const vendorIds = [...new Set((bookings ?? []).map((booking) => booking.vendor_id))];
    const catalogItemIds = [...new Set((bookings ?? [])
      .map((booking) => booking.catalog_item_id)
      .filter((id): id is string => typeof id === "string"))];
    const [vendorsResult, itemsResult] = await Promise.all([
      vendorIds.length
        ? context.supabase.from("vendors").select("id,display_name,district").in("id", vendorIds)
        : Promise.resolve({ data: [], error: null }),
      catalogItemIds.length
        ? context.supabase.from("catalog_items").select("id,name").in("id", catalogItemIds)
        : Promise.resolve({ data: [], error: null }),
    ]);
    if (vendorsResult.error || itemsResult.error) {
      return Response.json({ error: "booking_details_unavailable" }, { status: 503, headers: noStore });
    }

    const vendorsById = new Map((vendorsResult.data ?? []).map((vendor) => [vendor.id, vendor]));
    const itemsById = new Map((itemsResult.data ?? []).map((item) => [item.id, item]));
    const safeBookings = (bookings ?? []).map((booking) => ({
      ...booking,
      vendor_name: vendorsById.get(booking.vendor_id)?.display_name ?? null,
      vendor_district: vendorsById.get(booking.vendor_id)?.district ?? null,
      service_name: booking.catalog_item_id
        ? itemsById.get(booking.catalog_item_id)?.name ?? null
        : null,
      recipient_name: recipientName(booking.intake_answers),
    }));
    return Response.json({ bookings: safeBookings }, { headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }

  function recipientName(value: unknown): string | null {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
    const name = (value as Record<string, unknown>).recipientName;
    return typeof name === "string" ? name : null;
  }
}

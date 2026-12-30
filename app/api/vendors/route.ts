import { NextResponse } from "next/server";
import { SOUTH_AFRICAN_DISTRICTS, SOUTH_AFRICAN_PROVINCES, type SouthAfricanProvince } from "../../../lib/south-africa";
import { createSupabaseServerClient } from "../../../lib/supabase/server";

const DEFAULT_LATITUDE = -24.9;
const DEFAULT_LONGITUDE = 30.38;
interface NearbyVendor {
  vendor_id: string;
  distance_m: number;
}
interface TopProductPreview {
  id: string;
  name: string;
  price_minor: number;
  image_url: string | null;
  category: string;
  quantity_sold: number;
}
interface TopProductRow {
  vendor_id: string;
  products: TopProductPreview[];
}

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const latitude = Number(url.searchParams.get("lat") ?? DEFAULT_LATITUDE);
  const longitude = Number(url.searchParams.get("lng") ?? DEFAULT_LONGITUDE);
  const province = url.searchParams.get("province");
  const district = url.searchParams.get("district");
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90
    || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return NextResponse.json({ error: "invalid_location" }, { status: 400 });
  }
  if ((province === null) !== (district === null)
    || (province !== null && (!SOUTH_AFRICAN_PROVINCES.includes(province as SouthAfricanProvince)
      || !SOUTH_AFRICAN_DISTRICTS[province as SouthAfricanProvince]?.includes(district ?? "")))) {
    return NextResponse.json({ error: "invalid_district" }, { status: 400 });
  }

  try {
    const supabase = await createSupabaseServerClient();
    let distanceById = new Map<string, number>();
    let ids: string[];
    if (province && district) {
      const { data: districtRows, error } = await supabase.from("vendors")
        .select("id")
        .eq("status", "active")
        .eq("district", `${province} — ${district}`);
      if (error) throw new Error("vendor_district_query_failed");
      ids = (districtRows ?? []).map((vendor) => vendor.id);
      distanceById = new Map(ids.map((id) => [id, 0]));
    } else {
      const { data: nearby, error } = await supabase.rpc("discover_active_vendors", {
        p_latitude: latitude,
        p_longitude: longitude,
        p_radius_m: 50_000,
      });
      if (error) throw new Error("vendor_discovery_failed");
      const nearbyVendors = (nearby ?? []) as NearbyVendor[];
      ids = nearbyVendors.map((vendor) => vendor.vendor_id);
      distanceById = new Map(nearbyVendors.map((vendor) => [vendor.vendor_id, vendor.distance_m]));
    }

    if (ids.length === 0) {
      return NextResponse.json({ vendors: [] }, { headers: { "cache-control": "public, max-age=60, stale-while-revalidate=300" } });
    }
    const { data: vendors, error: vendorError } = await supabase.from("vendors")
      .select("id,display_name,district,banner_url,logo_url,vendor_type,operational_status,service_delivery_mode,payout_schedule,catalog_items(id,name,description,price_minor,item_type,volume_l,is_available,image_url,image_urls,department_id,category,prep_time_minutes,requires_custom_quote,requires_buyer_collection,collection_type,preparation_state,livestock_class,item_weight_kg,is_fuel_bundle)")
      .in("id", ids)
      .eq("catalog_items.is_available", true)
      .eq("status", "active");
    if (vendorError) throw new Error("vendor_catalog_failed");

    const { data: topRows, error: topError } = await supabase.rpc("vendor_top_products", { p_vendor_ids: ids });
    if (topError) throw new Error("vendor_top_products_failed");
    const topProducts = new Map<string, TopProductPreview[]>((topRows ?? []).map((row: TopProductRow) => [row.vendor_id, row.products]));
    const ordered = (vendors ?? [])
      .map((vendor) => {
        const catalogItems = vendor.catalog_items ?? [];
        const enrichedTopProducts = (topProducts.get(vendor.id) ?? [])
          .map((product) => {
            const catalogItem = catalogItems.find((item) => item.id === product.id);
            return catalogItem ? { ...product, ...catalogItem } : null;
          })
          .filter((product) => product !== null);
        return {
          ...vendor,
          distance_m: Math.round(distanceById.get(vendor.id) ?? 0),
          top_products: enrichedTopProducts,
        };
      })
      .sort((left, right) => left.distance_m - right.distance_m);
    return NextResponse.json({ vendors: ordered }, {
      headers: { "cache-control": "public, max-age=60, stale-while-revalidate=300" },
    });
  } catch {
    return NextResponse.json({ error: "discovery_unavailable" }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}

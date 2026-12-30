import { notFound } from "next/navigation";
import { CartProvider } from "../../../components/cart/CartProvider";
import { StoreDetail } from "../../../components/customer/StoreDetail";
import { createSupabaseServerClient } from "../../../lib/supabase/server";
import "../../../components/admin/admin.css";

export const dynamic = "force-dynamic";

export default async function StorePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const supabase = await createSupabaseServerClient();
    const { data: store, error } = await supabase.from("vendors")
      .select("id,display_name,district,banner_url,logo_url,vendor_type,operational_status,service_delivery_mode,payout_schedule,catalog_items(id,name,description,item_type,price_minor,is_available,image_url,image_urls,department_id,category,prep_time_minutes,requires_custom_quote,requires_buyer_collection,collection_type,preparation_state,livestock_class,item_weight_kg,is_fuel_bundle)")
      .eq("id", id)
      .eq("status", "active")
      .maybeSingle();
    if (error) return <main className="store-detail-error"><h1>Store unavailable</h1><p>We could not load this store right now. Please try again later.</p></main>;
    if (!store) notFound();
    return <main className="storefront store-detail-page" data-theme="dark">
      <CartProvider><StoreDetail store={{
        ...store,
        payout_schedule: store.payout_schedule === "48h" ? "48h" : "weekly",
        items: store.catalog_items ?? [],
      }} /></CartProvider>
    </main>;
  } catch {
    return <main className="store-detail-error"><h1>Store unavailable</h1><p>Connect to Supabase and try again.</p></main>;
  }
}

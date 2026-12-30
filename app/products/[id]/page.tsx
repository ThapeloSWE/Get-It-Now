import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { CartProvider } from "../../../components/cart/CartProvider";
import { ProductDetails } from "../../../components/customer/ProductDetails";
import { createSupabaseServerClient } from "../../../lib/supabase/server";
import { calculateShelfPriceMinor } from "../../../lib/pricing";
import "../../../components/admin/admin.css";

export const dynamic = "force-dynamic";

interface ProductPageProps { params: Promise<{ id: string }> }

export async function generateMetadata({ params }: ProductPageProps): Promise<Metadata> {
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return { title: "Product | Get It Now" };
  }
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("catalog_items").select("name").eq("id", id).maybeSingle();
  return { title: data ? `${data.name} | Get It Now` : "Product | Get It Now" };
}

export default async function ProductPage({ params }: ProductPageProps) {
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) notFound();
  const supabase = await createSupabaseServerClient();
  const { data: item, error } = await supabase.from("catalog_items")
    .select("id,vendor_id,name,description,item_type,price_minor,is_available,image_url,image_urls,category,requires_custom_quote,requires_buyer_collection,collection_type,preparation_state,livestock_class,item_weight_kg,is_fuel_bundle")
    .eq("id", id)
    .eq("is_available", true)
    .maybeSingle();
  if (error) return <main className="portal-shell"><p role="alert">Product details are temporarily unavailable.</p></main>;
  if (!item) notFound();

  const { data: vendor, error: vendorError } = await supabase.from("vendors")
    .select("id,display_name,status,district,payout_schedule,operational_status")
    .eq("id", item.vendor_id)
    .eq("status", "active")
    .maybeSingle();
  if (vendorError) return <main className="portal-shell"><p role="alert">Store details are temporarily unavailable.</p></main>;
  if (!vendor) notFound();
  if (item.item_type === "service") redirect(`/stores/${vendor.id}?book=${item.id}`);

  const priceMinor = calculateShelfPriceMinor(item.price_minor, vendor.payout_schedule === "48h" ? "48h" : "weekly");
  return <main className="product-detail-page">
    <CartProvider><ProductDetails item={{
      ...item,
      price_minor: priceMinor,
      base_price_minor: item.price_minor,
      vendor_name: vendor.display_name,
      vendor_status: vendor.operational_status,
      district: vendor.district,
    }} /></CartProvider>
  </main>;
}

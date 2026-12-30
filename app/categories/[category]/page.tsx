import { notFound } from "next/navigation";
import { CartProvider } from "../../../components/cart/CartProvider";
import { CategoryLanding } from "../../../components/customer/CategoryLanding";
import { getStoreCategory } from "../../../lib/store-categories";
import { createSupabaseServerClient } from "../../../lib/supabase/server";

export async function generateMetadata({ params }: { params: Promise<{ category: string }> }) {
  const { category: slug } = await params;
  const category = getStoreCategory(slug);
  if (!category) return { title: "Category not found | Get It Now" };
  return {
    title: `${category.title} | Get It Now`,
    description: category.description,
  };
}

export default async function CategoryPage({ params }: { params: Promise<{ category: string }> }) {
  const { category: slug } = await params;
  let category = getStoreCategory(slug);
  if (!category) {
    try {
      const supabase = await createSupabaseServerClient();
      const { data } = await supabase
        .from("marketplace_categories")
        .select("slug,name,description,cover_path")
        .eq("slug", slug)
        .eq("status", "active")
        .maybeSingle();
      if (data) {
        category = {
          slug: data.slug,
          key: "category.kotas",
          title: data.name,
          description: data.description ?? "Browse available products in this category.",
          image: data.cover_path || "/category-kotas.jpg",
          aliases: [data.slug],
        } as NonNullable<typeof category>;
      }
    } catch {}
  }
  if (!category) notFound();
  return <CartProvider><CategoryLanding category={category} /></CartProvider>;
}

import { notFound } from "next/navigation";
import { CartProvider } from "../../../components/cart/CartProvider";
import { CategoryLanding } from "../../../components/customer/CategoryLanding";
import { getStoreCategory, storeCategories } from "../../../lib/store-categories";

export function generateStaticParams() {
  return storeCategories.map(({ slug }) => ({ category: slug }));
}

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
  const category = getStoreCategory(slug);
  if (!category) notFound();
  return <CartProvider><CategoryLanding category={category} /></CartProvider>;
}

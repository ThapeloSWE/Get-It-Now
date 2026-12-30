import type { TranslationKey } from "./i18n";

export const storeCategories = [
  {
    slug: "kotas",
    key: "category.kotas",
    title: "Kotas & Takeaways",
    description: "Your favourite local meals, delivered fresh.",
    image: "/category-kotas.jpg",
    aliases: ["kota", "takeaway", "fast_food"],
  },
  {
    slug: "spaza",
    key: "category.spaza",
    title: "Spaza & Groceries",
    description: "Everyday essentials, delivered to your doorstep.",
    image: "/category-groceries.jpg",
    aliases: ["spaza", "grocer", "grocery", "groceries"],
  },
  {
    slug: "hardware",
    key: "category.hardware",
    title: "Hardware & Building",
    description: "Tools and building supplies from local hardware stores.",
    image: "/category-hardware.jpg",
    aliases: ["hardware", "building", "gas"],
  },
  {
    slug: "pharmacy",
    key: "category.pharmacy",
    title: "Pharmacy & Essentials",
    description: "Everyday healthcare and family essentials, closer to home.",
    image: "/category-pharmacy.jpg",
    aliases: ["pharmacy", "chemist", "healthcare"],
  },
  {
    slug: "alcohol",
    key: "category.alcohol",
    title: "Alcohol",
    description: "Licensed drinks and beverage packs.",
    image: "/categories/alcohol.jpg",
    aliases: ["alcohol", "beer", "wine", "spirits", "liquor"],
  },
  {
    slug: "livestock",
    key: "category.livestock",
    title: "Livestock",
    description: "Verified local poultry and livestock.",
    image: "/categories/livestock.jpg",
    aliases: ["livestock", "poultry", "goat", "sheep", "cattle"],
  },
  {
    slug: "braai_meat",
    key: "category.braaiMeat",
    title: "Braai Meat",
    description: "Butchery cuts, platters and braai essentials.",
    image: "/categories/braai_meat.jpg",
    aliases: ["braai", "butchery", "meat", "shisanyama"],
  },
  {
    slug: "clothes",
    key: "category.clothes",
    title: "Clothes",
    description: "Men's, women's, kids', footwear and workwear.",
    image: "/categories/clothes.jpg",
    aliases: ["clothes", "clothing", "fashion", "footwear", "school uniform"],
  },
] as const satisfies readonly {
  slug: string;
  key: TranslationKey;
  title: string;
  description: string;
  image: string;
  aliases: readonly string[];
}[];

export type StoreCategory = typeof storeCategories[number];

export function getStoreCategory(slug: string): StoreCategory | undefined {
  return storeCategories.find((category) => category.slug === slug);
}

export function categoryMatchesFilter(category: string, filter: string): boolean {
  const value = category.trim().toLowerCase().replace(/[\s&-]+/g, "_");
  if (value === filter) return true;
  const configured = storeCategories.find((item) => item.slug === filter);
  const aliases = configured?.aliases ?? (
    filter === "salons" ? ["salon", "hair", "beauty", "barber"]
      : filter === "braai_meat" ? ["braai", "butchery", "shisanyama"]
        : []
  );
  return aliases.some((alias) => value.includes(alias));
}

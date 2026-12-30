"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { calculateShelfPriceMinor } from "../../lib/pricing";
import { categoryMatchesFilter, type StoreCategory } from "../../lib/store-categories";
import { useCart } from "../cart/CartProvider";
import { ProductImage } from "./ProductImage";
import { useLocale } from "../LocaleProvider";

interface CategoryProduct {
  id: string;
  name: string;
  description: string | null;
  price_minor: number;
  image_url: string | null;
  category: string;
  item_type: "product" | "service";
  is_available: boolean;
  quantity_sold?: number;
  requires_buyer_collection?: boolean;
  collection_type?: "empties" | "crates" | "gas_cylinder" | "none";
  preparation_state?: "raw_butchery" | "hot_shisanyama" | null;
  department_id?: string | null;
}

interface CategoryVendor {
  id: string;
  display_name: string;
  district: string | null;
  distance_m: number;
  banner_url: string | null;
  logo_url: string | null;
  operational_status: "open" | "paused" | "closed";
  vendor_type: "retail" | "service" | "hybrid";
  payout_schedule: "weekly" | "48h";
  catalog_items: CategoryProduct[];
  top_products: CategoryProduct[];
}

interface DepartmentOption { id:string; slug:string; name:string; parent_id:string|null; is_department:boolean }

const janeFurseAreas = [
  "Jane Furse Plaza",
  "Memorial Hospital",
  "St Mark's College",
  "Madibong",
  "Ga-Moripane",
];

export function CategoryLanding({ category }: { category: StoreCategory }) {
  const { t } = useLocale();
  const { items, addItem } = useCart();
  const [vendors, setVendors] = useState<CategoryVendor[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [search, setSearch] = useState("");
  const [storeId, setStoreId] = useState("");
  const [area, setArea] = useState("");
  const [maxPrice, setMaxPrice] = useState("");
  const [deliveryOption, setDeliveryOption] = useState("");
  const [sort, setSort] = useState("popular");
  const [departmentFilter,setDepartmentFilter] = useState("");
  const [departments,setDepartments] = useState<DepartmentOption[]>([]);

  useEffect(() => {
    const params=new URLSearchParams(window.location.search);
    setDepartmentFilter(params.get("department")?.trim().toLowerCase()??"");
    const controller=new AbortController();
    void fetch("/api/taxonomy/categories",{cache:"no-store",signal:controller.signal})
      .then(async (response)=>response.ok?response.json():[])
      .then((payload:unknown)=>{
        if (!Array.isArray(payload)) return;
          setDepartments(payload.filter((item):item is DepartmentOption =>
          typeof item==="object"&&item!==null&&"id" in item&&typeof item.id==="string"
          &&"slug" in item&&typeof item.slug==="string"
          &&"name" in item&&typeof item.name==="string"
          &&"parent_id" in item&&(typeof item.parent_id==="string"||item.parent_id===null)
            &&"is_department" in item&&typeof item.is_department==="boolean"));
      })
      .catch(()=>setDepartments([]));
    return()=>controller.abort();
  },[]);

  useEffect(() => {
    const controller = new AbortController();
    const knownLocations: Record<string,{lat:number;lng:number}>={
      "Jane Furse":{lat:-24.7603,lng:29.8697},
      "Waterval":{lat:-23,lng:29.9},
      "Makhado":{lat:-23.0439,lng:29.904},
      "Polokwane":{lat:-23.9045,lng:29.4689},
      "Groblersdal":{lat:-25.168,lng:29.394},
      "Steelpoort":{lat:-24.733,lng:30.15},
      "Lebowakgomo":{lat:-23.833,lng:29.733},
      "Burgersfort":{lat:-24.668,lng:30.328},
      "Pretoria":{lat:-25.7479,lng:28.2293},
      "Johannesburg":{lat:-26.2041,lng:28.0473},
      "Potchefstroom":{lat:-26.7145,lng:27.097},
    };
    let savedTown="";
    try{savedTown=window.localStorage.getItem("get-it-town")||"";}catch{}
    const location=knownLocations[savedTown]??knownLocations["Jane Furse"];
    void fetch(`/api/vendors?lat=${location.lat}&lng=${location.lng}`, { signal: controller.signal })
      .then(async (response) => {
        const payload: unknown = await response.json();
        if (!response.ok || !isCategoryVendorPayload(payload)) {
          throw new Error("Category listings could not be loaded.");
        }
        setVendors(payload.vendors);
      })
      .catch((reason: unknown) => {
        if (reason instanceof Error && reason.name === "AbortError") return;
        setLoadError(reason instanceof Error ? reason.message : "Category listings could not be loaded.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, []);

  const categoryVendors = useMemo(() => vendors.filter((vendor) =>
    vendor.catalog_items.some((product) => product.item_type === "product" && categoryMatchesFilter(product.category, category.slug)),
  ), [category.slug, vendors]);

  const products = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    const maxMinor = maxPrice.trim() ? Math.round(Number(maxPrice) * 100) : Number.POSITIVE_INFINITY;
    const listing = categoryVendors.flatMap((vendor) => vendor.catalog_items
      .filter((product) => product.is_available && product.item_type === "product"
        && categoryMatchesFilter(product.category, category.slug)
        && (!departmentFilter || departmentChoices.find((department)=>department.slug===departmentFilter)?.id===product.department_id)
        && product.price_minor <= maxMinor
        && (!deliveryOption || String(Boolean(product.requires_buyer_collection)) === deliveryOption)
        && (!storeId || vendor.id === storeId)
        && (!area || vendor.district?.toLocaleLowerCase().includes(area.toLocaleLowerCase()))
        && (!query || `${product.name} ${product.description ?? ""} ${vendor.display_name}`.toLocaleLowerCase().includes(query)))
      .map((product) => ({ vendor, product })));
    return listing.sort((left, right) => {
      if (sort === "price-low") return left.product.price_minor - right.product.price_minor;
      if (sort === "price-high") return right.product.price_minor - left.product.price_minor;
      if (sort === "name") return left.product.name.localeCompare(right.product.name);
      const leftSales = left.product.quantity_sold
        ?? left.vendor.top_products.find((product) => product.id === left.product.id)?.quantity_sold
        ?? 0;
      const rightSales = right.product.quantity_sold
        ?? right.vendor.top_products.find((product) => product.id === right.product.id)?.quantity_sold
        ?? 0;
      return rightSales - leftSales || left.vendor.distance_m - right.vendor.distance_m;
    });
  }, [area, category.slug, categoryVendors, deliveryOption, departmentFilter, departments, maxPrice, search, sort, storeId]);

  const featuredProducts = useMemo(() => categoryVendors.flatMap((vendor) =>
    vendor.top_products
      .filter((product) => categoryMatchesFilter(product.category, category.slug))
      .map((product) => ({ vendor, product })),
  ).sort((left, right) => (right.product.quantity_sold ?? 0) - (left.product.quantity_sold ?? 0))
    .slice(0, 4), [category.slug, categoryVendors]);

  function addProduct(vendor: CategoryVendor, product: CategoryProduct) {
    if (vendor.operational_status !== "open" || product.item_type !== "product" || !product.is_available) return;
    const priceMinor = calculateShelfPriceMinor(product.price_minor, vendor.payout_schedule === "48h" ? "48h" : "weekly");
    addItem({
      catalogItemId: product.id,
      vendorId: vendor.id,
      vendorName: vendor.display_name,
      name: product.name,
      priceMinor,
      basePriceMinor: product.price_minor,
      imageUrl: product.image_url,
      category: product.category,
      requiresBuyerCollection: product.requires_buyer_collection ?? false,
      collectionType: product.collection_type ?? "none",
      preparationState: product.preparation_state ?? null,
    });
  }

  const areaChoices = [...new Set([...janeFurseAreas, ...categoryVendors.map((vendor) => vendor.district).filter((value): value is string => Boolean(value))])];
  const parentCategory = departments.find((item) => item.is_department===false && item.slug===category.slug);
  const departmentChoices = departments.filter((item) => item.is_department && item.parent_id===parentCategory?.id);

  return <main className="category-marketplace">
    <div className="category-breadcrumbs" aria-label="Breadcrumb">
      <Link href="/">Home</Link><span aria-hidden="true">›</span><Link href="/stores">Stores</Link>
      <span aria-hidden="true">›</span><span aria-current="page">{t(category.key)}</span>
    </div>
    <header className="category-marketplace-hero" style={{
      backgroundImage: `linear-gradient(90deg,rgba(9,9,11,.88),rgba(9,9,11,.22)),url("${category.image}")`,
    }}>
      <div>
        <p className="admin-eyebrow">LOCAL MARKETPLACE</p>
        <h1>{category.title.toLocaleUpperCase()}</h1>
        <p>{category.description}</p>
        <Link className="storefront-primary" href="#category-products">Browse {category.title} <span aria-hidden="true">→</span></Link>
        <div className="category-marketplace-trust"><span>Local stores</span><span>Digital checkout</span><span>Delivery options at checkout</span></div>
      </div>
    </header>

    <section className="category-section" aria-labelledby="category-stores-title">
      <div className="category-section-heading"><div><p className="admin-eyebrow">NEAR YOUR CORRIDOR</p><h2 id="category-stores-title">Featured {category.title} stores</h2></div>
        <Link href="/stores">See all stores →</Link></div>
      {loading && <p className="category-status" role="status">Loading local stores…</p>}
      {loadError && <p className="category-status category-error" role="alert">{loadError}</p>}
      {!loading && !loadError && categoryVendors.length === 0 && <p className="category-status">No active stores in this category are listed in your area yet.</p>}
      <div className="category-store-grid">
        {categoryVendors.slice(0, 4).map((vendor) => <Link className="category-store-card" href={`/stores/${vendor.id}`} key={vendor.id}>
          <span className="category-store-cover" style={{
            backgroundImage: `linear-gradient(0deg,rgba(9,9,11,.82),rgba(9,9,11,.04)),url("${vendor.banner_url || category.image}")`,
          }}><strong>{vendor.display_name}</strong></span>
          <span className="category-store-meta">{vendor.district ?? "Your selected area"} · {(vendor.distance_m / 1000).toFixed(1)} km</span>
          <span className="category-store-meta">{vendor.operational_status === "open" ? "Open for orders" : "Currently unavailable"} · View store →</span>
        </Link>)}
      </div>
    </section>

    {featuredProducts.length > 0 && <section className="category-section" aria-labelledby="category-bestsellers-title">
      <div className="category-section-heading"><div><p className="admin-eyebrow">POPULAR IN YOUR AREA</p><h2 id="category-bestsellers-title">Best sellers</h2></div></div>
      <div className="category-product-grid">
        {featuredProducts.map(({ vendor, product }) => <CategoryProductCard key={`${vendor.id}:${product.id}`}
          vendor={vendor} product={product} addProduct={addProduct} alreadyInCart={items.some((item) => item.catalogItemId === product.id)} />)}
      </div>
    </section>}

    <section className="category-offers" aria-label="Special offers">
      <div><p className="admin-eyebrow">SPECIAL OFFERS</p><h2>Local deals from listed stores</h2>
        <p>Offers will appear here when participating stores publish promotions. No unverified discounts are shown.</p></div>
      <Link href="/stores?deals=1">Browse store listings →</Link>
    </section>

    <section className="category-section" id="category-products" aria-labelledby="category-products-title">
      <div className="category-section-heading"><div><p className="admin-eyebrow">SHOP LOCAL</p><h2 id="category-products-title">Popular products</h2></div>
        <span>{products.length} available</span></div>
      {departmentChoices.length>0&&<div className="category-department-chips" role="group" aria-label="Department filters">
        <button type="button" aria-pressed={!departmentFilter} onClick={()=>{setDepartmentFilter("");history.replaceState(null,"",`/categories/${category.slug}`)}}>All departments</button>
        {departmentChoices.map((department)=><button type="button" key={department.id}
          aria-pressed={departmentFilter===department.slug}
          onClick={()=>{setDepartmentFilter(department.slug);const url=new URL(window.location.href);url.searchParams.set("department",department.slug);history.replaceState(null,"",url.pathname+url.search);}}>
          {department.name}
        </button>)}
      </div>}
      <div className="category-filter-bar">
        <label className="category-search"><span>Search this category</span><input type="search" value={search}
          onChange={(event) => setSearch(event.target.value)} placeholder={`Search ${category.title.toLocaleLowerCase()}…`} /></label>
        <label><span>Delivery area</span><select value={area} onChange={(event) => setArea(event.target.value)}>
          <option value="">All areas</option>{areaChoices.map((choice) => <option value={choice} key={choice}>{choice}</option>)}
        </select></label>
        <label><span>Store</span><select value={storeId} onChange={(event) => setStoreId(event.target.value)}>
          <option value="">All stores</option>{categoryVendors.map((vendor) => <option value={vendor.id} key={vendor.id}>{vendor.display_name}</option>)}
        </select></label>
        <label><span>Maximum price (R)</span><input type="number" min="0" step="1" value={maxPrice}
          onChange={(event) => setMaxPrice(event.target.value)} placeholder="Any price" /></label>
        <label><span>Delivery options</span><select value={deliveryOption} onChange={(event) => setDeliveryOption(event.target.value)}>
          <option value="">All listed items</option><option value="false">No collection required</option>
          <option value="true">Buyer collection required</option>
        </select></label>
        <label><span>Sort by</span><select value={sort} onChange={(event) => setSort(event.target.value)}>
          <option value="popular">Popular</option><option value="price-low">Price: low to high</option>
          <option value="price-high">Price: high to low</option><option value="name">Name</option>
        </select></label>
      </div>
      {loading && <p className="category-status" role="status">Loading products…</p>}
      {loadError && <p className="category-status category-error" role="alert">{loadError}</p>}
      {!loading && !loadError && products.length === 0 && <p className="category-status">No available products match these filters.</p>}
      <div className="category-product-grid">
        {products.map(({ vendor, product }) => <CategoryProductCard key={`${vendor.id}:${product.id}`}
          vendor={vendor} product={product} addProduct={addProduct} alreadyInCart={items.some((item) => item.catalogItemId === product.id)} />)}
      </div>
      <p className="category-regulatory-note">Availability and product rules vary by store and are confirmed during checkout. Pharmacy items remain subject to applicable regulations and prescription requirements.</p>
    </section>
  </main>;
}

function CategoryProductCard({ vendor, product, addProduct, alreadyInCart }: {
  vendor: CategoryVendor;
  product: CategoryProduct;
  addProduct: (vendor: CategoryVendor, product: CategoryProduct) => void;
  alreadyInCart: boolean;
}) {
  const salePrice = calculateShelfPriceMinor(product.price_minor, vendor.payout_schedule === "48h" ? "48h" : "weekly");
  return <article className="category-product-card">
    <ProductImage className="category-product-image" imageUrl={product.image_url} name={product.name} category={product.category} />
    <div className="category-product-details">
      <span className="category-product-availability">Available</span>
      <h3><Link href={`/products/${product.id}`}>{product.name}</Link></h3>
      <p>{vendor.display_name}</p>
      <strong>R {(salePrice / 100).toFixed(2)}</strong>
      <button type="button" disabled={vendor.operational_status !== "open"}
        onClick={() => addProduct(vendor, product)}>{vendor.operational_status !== "open" ? "Store closed" : alreadyInCart ? "Add another" : "Add to cart"}</button>
    </div>
  </article>;
}

function isCategoryVendorPayload(value: unknown): value is { vendors: CategoryVendor[] } {
  if (!value || typeof value !== "object" || !("vendors" in value) || !Array.isArray(value.vendors)) return false;
  return value.vendors.every((vendor) => typeof vendor === "object" && vendor !== null
    && "id" in vendor && typeof vendor.id === "string"
    && "display_name" in vendor && typeof vendor.display_name === "string"
    && "catalog_items" in vendor && Array.isArray(vendor.catalog_items)
    && "top_products" in vendor && Array.isArray(vendor.top_products));
}

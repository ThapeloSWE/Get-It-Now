"use client";

import Link from "next/link";
import { useState } from "react";
import { useCart } from "../cart/CartProvider";
import { ProductImage } from "./ProductImage";

interface ProductDetailsItem {
  id: string;
  vendor_id: string;
  vendor_name: string;
  vendor_status: string;
  district: string | null;
  name: string;
  description: string | null;
  price_minor: number;
  base_price_minor: number;
  image_url: string | null;
  image_urls: string[] | null;
  category: string;
  requires_custom_quote: boolean | null;
  requires_buyer_collection: boolean | null;
  collection_type: "empties" | "crates" | "gas_cylinder" | "none" | null;
  preparation_state: "raw_butchery" | "hot_shisanyama" | null;
}

export function ProductDetails({ item }: { item: ProductDetailsItem }) {
  const { addItem, items } = useCart();
  const [quantity, setQuantity] = useState(1);
  const [message, setMessage] = useState("");
  const [activeImage, setActiveImage] = useState(0);
  const gallery = [item.image_url, ...(item.image_urls ?? [])]
    .filter((value, index, values): value is string => Boolean(value) && values.indexOf(value) === index)
    .slice(0, 5);
  const inCart = items.find((line) => line.catalogItemId === item.id)?.quantity ?? 0;
  const canAdd = item.vendor_status === "open" && inCart + quantity <= 99;

  function addToCart() {
    if (!canAdd) return;
    for (let index = 0; index < quantity; index += 1) {
      addItem({
        catalogItemId: item.id,
        vendorId: item.vendor_id,
        vendorName: item.vendor_name,
        name: item.name,
        priceMinor: item.price_minor,
        basePriceMinor: item.base_price_minor,
        imageUrl: item.image_url,
        category: item.category,
        requiresBuyerCollection: item.requires_buyer_collection ?? false,
        collectionType: item.collection_type ?? "none",
        preparationState: item.preparation_state,
      });
    }
    setMessage(`${quantity} added to your cart.`);
  }

  return <section className="portal-shell product-detail-shell">
    <nav className="category-breadcrumbs" aria-label="Breadcrumb">
      <Link href="/">Home</Link><span aria-hidden="true">›</span><Link href="/stores">Stores</Link>
      <span aria-hidden="true">›</span><Link href={`/stores/${item.vendor_id}`}>{item.vendor_name}</Link>
      <span aria-hidden="true">›</span><span aria-current="page">{item.name}</span>
    </nav>
    <article className="product-detail-card">
      <div className="product-detail-media">
        {gallery.length > 0
          ? <img className="product-detail-gallery-main" src={gallery[activeImage] ?? gallery[0]} alt={`${item.name} image ${activeImage + 1}`} />
          : <ProductImage imageUrl={null} name={item.name} category={item.category} />}
        {gallery.length > 1 && <>
          <button type="button" className="product-gallery-arrow product-gallery-prev"
            aria-label="Previous image" onClick={() => setActiveImage((current) => (current - 1 + gallery.length) % gallery.length)}>‹</button>
          <button type="button" className="product-gallery-arrow product-gallery-next"
            aria-label="Next image" onClick={() => setActiveImage((current) => (current + 1) % gallery.length)}>›</button>
          <div className="product-gallery-thumbnails" aria-label="Product images">
            {gallery.map((image, index) => <button type="button" key={image}
              className={index === activeImage ? "active" : ""} aria-label={`View image ${index + 1}`}
              aria-current={index === activeImage ? "true" : undefined}
              onClick={() => setActiveImage(index)}>
              <img src={image} alt="" />
            </button>)}
          </div>
        </>}
      </div>
      <div className="product-detail-copy">
        <p className="admin-eyebrow">{item.category}</p>
        <h1>{item.name}</h1>
        <Link href={`/stores/${item.vendor_id}`}>{item.vendor_name}</Link>
        <p className="product-detail-location">{item.district ?? "Local store"}</p>
        <strong className="product-detail-price">R{(item.price_minor / 100).toFixed(2)}</strong>
        <p>{item.description || "Product details have not been provided by this store."}</p>
        {item.requires_buyer_collection && <p className="portal-notice">This item has a returnable-container collection requirement. Review checkout details before ordering.</p>}
        <div className="product-detail-purchase">
          <label>Quantity
            <input type="number" min="1" max={Math.max(1, 99 - inCart)} value={quantity}
              onChange={(event) => setQuantity(Math.max(1, Math.min(99 - inCart, Number(event.target.value) || 1)))} />
          </label>
          <button type="button" className="portal-primary" disabled={!canAdd} onClick={addToCart}>
            {item.vendor_status === "open" ? "Add to cart" : "Store unavailable"}
          </button>
        </div>
        {message && <p role="status">{message}</p>}
        {inCart > 0 && <p className="portal-muted">{inCart} currently in cart.</p>}
        <Link className="product-detail-cart-link" href="/cart">Review cart →</Link>
      </div>
    </article>
  </section>;
}

"use client";

import { useCart } from "./CartProvider";
import { ProductImage } from "../customer/ProductImage";
import { calculateDeliveryFeeMinor } from "../../lib/pricing";
import { EXTRA_STORE_FEES_MINOR, MINIMUM_BASKET_MINOR, SMALL_BASKET_SERVICE_FEE_MINOR } from "../../lib/constants.ts";

const money = (minor: number) => `R${(minor / 100).toFixed(2)}`;

export function CartSummary() {
  const { items, subtotalMinor, setQuantity, removeItem } = useCart();
  const vendors = items.reduce((groups, item) => {
    const group = groups.get(item.vendorId) ?? { name: item.vendorName, items: [], subtotalMinor: 0 };
    group.items.push(item);
    group.subtotalMinor += item.priceMinor * item.quantity;
    groups.set(item.vendorId, group);
    return groups;
  }, new Map<string, { name: string; items: typeof items; subtotalMinor: number }>());
  const stopEntries = [...vendors.entries()];
  const stopCount = vendors.size;
  const extraStoreCount = Math.max(0, stopCount - 1);
  const baseDeliveryMinor = stopCount > 0 ? calculateDeliveryFeeMinor(0, "bicycle") : 0;
  const multiStopAddonMinor = extraStoreCount * EXTRA_STORE_FEES_MINOR.bicycle;
  const buyerFeeMinor = subtotalMinor < MINIMUM_BASKET_MINOR && subtotalMinor > 0 ? SMALL_BASKET_SERVICE_FEE_MINOR : 0;
  const estimatedTotalMinor = subtotalMinor + baseDeliveryMinor + multiStopAddonMinor + buyerFeeMinor;

  return (
    <section className="card" style={{ padding: 20 }}>
      <h2 style={{ marginTop: 0 }}>Your cart</h2>
      {items.length === 0
        ? <p style={{ color: "var(--muted)" }}>Your cart is empty.</p>
        : <p style={{ color: "var(--muted)" }}>{vendors.size} vendor pickup{vendors.size === 1 ? "" : "s"}</p>}
      {vendors.size > 1 && <p className="card" style={{ padding: 10, marginBottom: 12 }}>
        <strong>Group / multi-store order</strong><br />
        <span style={{ color: "var(--muted)", fontSize: 14 }}>Each store stays separately trackable while checkout combines delivery and payment accounting.</span>
      </p>}
      {items.length > 0 && <section className="multi-node-route" aria-label="Pickup stop sequence">
        <div className="multi-node-heading"><h3>Multi-node route</h3><span>{stopCount} STOP{stopCount === 1 ? "" : "S"}</span></div>
        <div className="multi-node-line">
          {stopEntries.map(([vendorId, vendor], index) => <div className="multi-node-stop" key={vendorId}>
            <span className="node-index">{String(index + 1).padStart(2, "0")}</span>
            <strong>{vendor.name.toUpperCase()}</strong>
          </div>)}
        </div>
        <div className="tiered-delivery">
          <h4>TIERED DELIVERY CALCULATOR</h4>
          <dl>
            <dt>Base Delivery (Stop 1)</dt><dd>{money(baseDeliveryMinor)}</dd>
            <dt>Multi-Stop Add-ons</dt><dd>{money(multiStopAddonMinor)}</dd>
            <dt>Buyer Service Fee</dt><dd>{money(buyerFeeMinor)}</dd>
            <dt className="grand-total">Grand Total estimate</dt><dd className="grand-total">{money(estimatedTotalMinor)}</dd>
          </dl>
          <p>Final delivery price includes the road-distance quote at checkout.</p>
        </div>
      </section>}
      {[...vendors.entries()].map(([vendorId, vendor]) => (
        <section key={vendorId} aria-label={`${vendor.name} items`} style={{ borderTop: "1px solid #27272a", paddingTop: 12, marginTop: 12 }}>
          <h3 style={{ margin: "0 0 4px" }}>{vendor.name}</h3>
          {vendor.items.map((item) => (
            <div key={item.catalogItemId} style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "12px 0", borderBottom: "1px solid #27272a" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                <ProductImage imageUrl={item.imageUrl ?? null} name={item.name} category={item.category ?? "General"} className="cart-product-image" />
                <div><strong>{item.name}</strong><div style={{ color: "var(--muted)", fontSize: 14 }}>{money(item.priceMinor)} each</div></div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <button aria-label={`Decrease ${item.name}`} onClick={() => setQuantity(item.catalogItemId, item.quantity - 1)}>−</button>
                <span>{item.quantity}</span>
                <button aria-label={`Increase ${item.name}`} disabled={item.quantity >= 99} title={item.quantity >= 99 ? "Maximum quantity is 99" : undefined} onClick={() => setQuantity(item.catalogItemId, item.quantity + 1)}>+</button>
                <button aria-label={`Remove ${item.name}`} onClick={() => removeItem(item.catalogItemId)} style={{ color: "#ff5964" }}>Remove</button>
              </div>
            </div>
          ))}
          <strong style={{ display: "block", textAlign: "right", marginTop: 10 }}>
            {vendor.name} subtotal {money(vendor.subtotalMinor)}
          </strong>
        </section>
      ))}
      <strong style={{ display: "block", textAlign: "right", marginTop: 16 }}>Subtotal {money(subtotalMinor)}</strong>
    </section>
  );
}

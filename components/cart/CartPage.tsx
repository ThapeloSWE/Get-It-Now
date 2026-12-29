"use client";

import Link from "next/link";
import { CartSummary } from "./CartSummary";
import { useCart } from "./CartProvider";

export function CartPage() {
  const { items } = useCart();
  const vendorCount = new Set(items.map((item) => item.vendorId)).size;

  return <main className="shell">
    <header className="cart-page-header">
      <Link href="/stores">Continue shopping</Link>
      <h1>Your cart</h1>
    </header>
    <CartSummary />
    {items.length > 0 && (vendorCount > 3
      ? <p role="alert">Remove vendor stops to continue. A route supports up to 3 stops.</p>
      : <Link className="cart-checkout-link" href="/checkout">CHECKOUT →</Link>)}
  </main>;
}

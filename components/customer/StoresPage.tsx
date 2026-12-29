"use client";

import { CartProvider } from "../cart/CartProvider";
import { useTheme } from "../useTheme";
import { VendorDiscovery } from "./VendorDiscovery";

export function StoresPage({ initialSearch = "" }: { initialSearch?: string }) {
  const { dark } = useTheme();
  return <CartProvider>
    <div className="storefront" data-theme={dark ? "dark" : "light"}>
      <main className="shell">
        <h1>Local stores and services</h1>
        <p>Explore vendors and services available in your selected area.</p>
        <VendorDiscovery search={initialSearch.trim()} />
      </main>
    </div>
  </CartProvider>;
}

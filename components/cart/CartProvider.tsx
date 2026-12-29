"use client";

import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { parseStoredCart, type CartItem } from "./cart-storage";

export type { CartItem } from "./cart-storage";

interface CartContextValue {
  items: CartItem[];
  addItem: (item: Omit<CartItem, "quantity">) => void;
  setQuantity: (catalogItemId: string, quantity: number) => void;
  removeItem: (catalogItemId: string) => void;
  clear: () => void;
  subtotalMinor: number;
  baseSubtotalMinor: number;
}

const CartContext = createContext<CartContextValue | null>(null);
const STORAGE_KEY = "get-it-cart";

export function CartProvider({ children }: Readonly<{ children: React.ReactNode }>) {
  const [items, setItems] = useState<CartItem[]>([]);
  const [storageState, setStorageState] = useState<"loading" | "ready" | "unavailable" | "invalid">("loading");
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved !== null) {
        const parsed = parseStoredCart(saved);
        if (!parsed) {
          setStorageState("invalid");
          return;
        }
        setItems(parsed);
      }
      setStorageState("ready");
    } catch {
      setStorageState("unavailable");
    }
  }, []);
  useEffect(() => {
    if (storageState !== "ready") return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
      window.dispatchEvent(new Event("getit:cart-changed"));
    } catch {
      setStorageState("unavailable");
    }
  }, [items, storageState]);

  const value = useMemo<CartContextValue>(() => ({
    items,
    addItem: (item) => setItems((current) => {
      const existing = current.find((line) => line.catalogItemId === item.catalogItemId);
      if (existing) return current.map((line) => line.catalogItemId === item.catalogItemId ? { ...line, quantity: Math.min(line.quantity + 1, 99) } : line);
      if (current.length >= 50) return current;
      return [...current, { ...item, quantity: 1 }];
    }),
    setQuantity: (id, quantity) => setItems((current) => !Number.isSafeInteger(quantity) ? current : quantity > 0
      ? current.map((line) => line.catalogItemId === id ? { ...line, quantity: Math.min(quantity, 99) } : line)
      : current.filter((line) => line.catalogItemId !== id)),
    removeItem: (id) => setItems((current) => current.filter((line) => line.catalogItemId !== id)),
    clear: () => setItems([]),
    subtotalMinor: items.reduce((total, item) => total + item.priceMinor * item.quantity, 0),
    baseSubtotalMinor: items.reduce((total, item) => total + (item.basePriceMinor ?? item.priceMinor) * item.quantity, 0),
  }), [items]);
  return <CartContext.Provider value={value}>
    {storageState === "unavailable" && <p role="alert" className="shell" style={{ color: "#ff5964" }}>Your cart cannot be saved on this device. It will be lost when you leave or reload the page.</p>}
    {storageState === "invalid" && <p role="alert" className="shell" style={{ color: "#ff5964" }}>Your saved cart could not be read. It has not been overwritten; changes in this session will not be saved.</p>}
    {children}
  </CartContext.Provider>;
}

export function useCart() {
  const context = useContext(CartContext);
  if (!context) throw new Error("useCart must be used within CartProvider");
  return context;
}

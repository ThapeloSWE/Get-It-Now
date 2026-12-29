import assert from "node:assert/strict";
import { test } from "node:test";
import { parseStoredCart } from "../components/cart/cart-storage.ts";

const item = {
  catalogItemId: "item-1", vendorId: "vendor-1", vendorName: "Example vendor",
  name: "Example item", priceMinor: 1250, quantity: 2,
};

test("saved cart is validated without changing valid values", () => {
  assert.deepEqual(parseStoredCart(JSON.stringify([item])), [item]);
  assert.deepEqual(parseStoredCart(JSON.stringify([{
    ...item,
    category: "alcohol",
    requiresBuyerCollection: true,
    collectionType: "crates",
    preparationState: "raw_butchery",
  }]))?.[0], {
    ...item,
    category: "alcohol",
    requiresBuyerCollection: true,
    collectionType: "crates",
    preparationState: "raw_butchery",
  });
  assert.deepEqual(parseStoredCart("[]"), []);
});

test("malformed, duplicate, or out-of-range saved carts are rejected", () => {
  for (const value of [
    "not-json", "null", "{}",
    JSON.stringify([{ ...item, quantity: 0 }]),
    JSON.stringify([{ ...item, quantity: 100 }]),
    JSON.stringify([{ ...item, priceMinor: -1 }]),
    JSON.stringify([{ ...item, name: null }]),
    JSON.stringify([{ ...item, collectionType: "invalid" }]),
    JSON.stringify([{ ...item, preparationState: "uncooked" }]),
    JSON.stringify([item, item]),
    JSON.stringify(Array.from({ length: 51 }, (_, i) => ({ ...item, catalogItemId: String(i) }))),
  ]) {
    assert.equal(parseStoredCart(value), null, value);
  }
});

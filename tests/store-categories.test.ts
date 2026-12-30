import assert from "node:assert/strict";
import { test } from "node:test";
import { categoryMatchesFilter, getStoreCategory, storeCategories } from "../lib/store-categories.ts";

test("all marketplace categories have dedicated covers", () => {
  assert.deepEqual(storeCategories.map((category) => category.slug),
    ["kotas", "spaza", "hardware", "pharmacy", "alcohol", "livestock", "braai_meat", "clothes"]);
  for (const category of storeCategories) {
    assert.ok(category.image.startsWith("/"));
    assert.ok(category.title.length > 3);
    assert.equal(getStoreCategory(category.slug), category);
  }
  assert.equal(getStoreCategory("unknown"), undefined);
});

test("category matching recognizes common catalog labels", () => {
  assert.equal(categoryMatchesFilter("Kota meals", "kotas"), true);
  assert.equal(categoryMatchesFilter("spaza_shop", "spaza"), true);
  assert.equal(categoryMatchesFilter("building supplies", "hardware"), true);
  assert.equal(categoryMatchesFilter("personal healthcare", "pharmacy"), true);
  assert.equal(categoryMatchesFilter("beauty salon", "kotas"), false);
});

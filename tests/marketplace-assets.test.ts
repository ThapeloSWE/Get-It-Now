import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";

const wiredMarketplaceImages = [
  "public/local-corridor-photo.jpg",
  "public/category-kotas.jpg",
  "public/category-groceries.jpg",
  "public/category-hardware.jpg",
  "public/category-pharmacy.jpg",
  "public/categories/alcohol.jpg",
  "public/categories/livestock.jpg",
  "public/categories/braai_meat.jpg",
  "public/categories/salons.jpg",
  "public/services/barber.jpg",
  "public/services/car-wash.jpg",
  "public/services/clinic.jpg",
  "public/services/laundry.jpg",
  "public/services/tyre-repair.jpg",
];

test("every marketplace category, hero, and service image wired in the home UI exists", () => {
  for (const imagePath of wiredMarketplaceImages) {
    assert.equal(existsSync(new URL(`../${imagePath}`, import.meta.url)), true, `${imagePath} should exist`);
  }
});

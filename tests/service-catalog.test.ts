import assert from "node:assert/strict";
import { test } from "node:test";
import { getServiceCategoryId, getServiceImageFallback } from "../lib/services/catalog.ts";

test("local services map to the mockup categories and optimized image assets", () => {
  assert.equal(getServiceCategoryId({ category: "car_wash", name: "Mobile valet" }), "carwash");
  assert.equal(getServiceCategoryId({ category: "medical", name: "Clinic consultation" }), "health");
  assert.equal(getServiceCategoryId({ category: "tyre_repair", name: "Puncture repair" }), "tyre");
  assert.equal(getServiceCategoryId({ category: "Hair & Beauty", name: "Braids" }), "salon");
  assert.equal(getServiceCategoryId({ category: "Laundry", name: "Wash and fold" }), "laundry");
  assert.equal(getServiceImageFallback({ category: "carwash", name: "Valet" }), "/services/car-wash.jpg");
  assert.equal(getServiceImageFallback({ category: "Clinic", name: "Check-up" }), "/services/clinic.jpg");
});

test("unrecognized services remain discoverable without inventing an image", () => {
  assert.equal(getServiceCategoryId({ category: "Custom local service", name: "Something new" }), "other");
  assert.equal(getServiceImageFallback({ category: "Custom local service", name: "Something new" }), null);
});

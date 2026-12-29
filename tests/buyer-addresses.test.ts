import assert from "node:assert/strict";
import { test } from "node:test";
import { patchBuyerAddressSchema } from "../lib/server/buyer-addresses.ts";

const address = {
  label: "Home",
  province: "Limpopo",
  district: "Jane Furse",
  streetAddress: "12 Main Road",
  landmarkNotes: null,
  latitude: -24.76,
  longitude: 29.87,
  handoverPreference: "direct",
  isDefault: false,
};

test("buyer address edits accept only validated owner address fields", () => {
  const parsed = patchBuyerAddressSchema.parse({
    action: "edit",
    id: "11111111-1111-4111-8111-111111111111",
    ...address,
  });
  assert.equal(parsed.action, "edit");
  assert.equal(parsed.streetAddress, "12 Main Road");
  assert.equal(patchBuyerAddressSchema.safeParse({
    action: "edit",
    id: "11111111-1111-4111-8111-111111111111",
    ...address,
    userId: "attacker-controlled",
  }).success, false);
});

test("setting a default address accepts only a valid address id", () => {
  assert.deepEqual(patchBuyerAddressSchema.parse({
    action: "default",
    id: "11111111-1111-4111-8111-111111111111",
  }), {
    action: "default",
    id: "11111111-1111-4111-8111-111111111111",
  });
  assert.equal(patchBuyerAddressSchema.safeParse({ action: "default", id: "not-a-uuid" }).success, false);
});

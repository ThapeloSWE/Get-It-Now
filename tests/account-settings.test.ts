import assert from "node:assert/strict";
import { test } from "node:test";
import { accountSettingsSchema } from "../lib/server/account-settings.ts";

test("account settings accept profile phone and preferred town updates", () => {
  assert.deepEqual(accountSettingsSchema.parse({
    firstName: "  Amina ",
    lastName: " Dlamini ",
    phone: " 0712345678 ",
    defaultTown: " Jane Furse ",
  }), {
    firstName: "Amina",
    lastName: "Dlamini",
    phone: "0712345678",
    defaultTown: "Jane Furse",
  });
  assert.equal(accountSettingsSchema.safeParse({ defaultTown: "" }).success, true);
});

test("account settings reject partial names, invalid phones, and unexpected fields", () => {
  assert.equal(accountSettingsSchema.safeParse({ firstName: "Amina" }).success, false);
  assert.equal(accountSettingsSchema.safeParse({ phone: "123" }).success, false);
  assert.equal(accountSettingsSchema.safeParse({ defaultTown: "Town", role: "admin" }).success, false);
});

test("account notification preferences require both supported preference groups", () => {
  const preferences = {
    order_updates: { push: true, email: false, whatsapp: true },
    promos: { push: false, email: true, whatsapp: false },
  };
  assert.equal(accountSettingsSchema.safeParse({ notificationPrefs: preferences }).success, true);
  assert.equal(accountSettingsSchema.safeParse({
    notificationPrefs: { order_updates: preferences.order_updates },
  }).success, false);
});

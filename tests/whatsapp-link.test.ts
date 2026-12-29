import assert from "node:assert/strict";
import { test } from "node:test";
import { createWhatsAppLink, hasWhatsAppOrderConsent, normalizeSouthAfricanWhatsAppNumber } from "../lib/messaging/whatsapp-link.ts";

test("normalizes South African WhatsApp numbers into international format", () => {
  assert.equal(normalizeSouthAfricanWhatsAppNumber("082 123 4567"), "27821234567");
  assert.equal(normalizeSouthAfricanWhatsAppNumber("+27 (82) 123-4567"), "27821234567");
  assert.equal(normalizeSouthAfricanWhatsAppNumber("0027821234567"), "27821234567");
  assert.equal(normalizeSouthAfricanWhatsAppNumber("123"), null);
});

test("WhatsApp links are withheld until consent and encode contextual messages", () => {
  assert.equal(hasWhatsAppOrderConsent({ order_updates: { whatsapp: true } }), true);
  assert.equal(hasWhatsAppOrderConsent({ order_updates: { whatsapp: false } }), false);
  assert.equal(hasWhatsAppOrderConsent(null), false);
  assert.deepEqual(createWhatsAppLink("0821234567", "Order #123", false), { url: null, requiresConsent: true });
  const enabled = createWhatsAppLink("0821234567", "Order #123: I'm at the gate", true);
  assert.equal(enabled.requiresConsent, false);
  assert.equal(enabled.url, "https://wa.me/27821234567?text=Order%20%23123%3A%20I'm%20at%20the%20gate");
});

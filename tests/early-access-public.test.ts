import assert from "node:assert/strict";
import { test } from "node:test";
import { handlePublicEarlyAccess } from "../lib/server/early-access-cors.ts";
import { createLogger } from "../lib/server/log.ts";

const origin = "https://getitnow.org.za";
const deps = {
  log: createLogger("test", {}, () => {}),
  save: async () => ({ saved: true, error: false }),
};

test("public signup enforces origin and handles browser preflight", async () => {
  const preflight = new Request("https://example.test", { method: "OPTIONS", headers: { origin } });
  const res = await handlePublicEarlyAccess(preflight, origin, deps);
  assert.equal(res.status, 204);
  assert.equal(res.headers.get("access-control-allow-origin"), origin);
  assert.equal(res.headers.get("vary"), "Origin");
  for (const badOrigin of ["https://attacker.test", "null", ""]) {
    const req = new Request("https://example.test", { method: "OPTIONS", headers: badOrigin ? { origin: badOrigin } : {} });
    const bad = await handlePublicEarlyAccess(req, origin, deps);
    assert.equal(bad.status, 403);
    assert.equal(bad.headers.get("access-control-allow-origin"), null);
  }
  assert.equal((await handlePublicEarlyAccess(preflight, "", deps)).status, 403);
  const get = new Request("https://example.test", { headers: { origin } });
  assert.equal((await handlePublicEarlyAccess(get, origin, deps)).status, 405);
});

test("public signup returns CORS headers on success and validation errors", async () => {
  const body = {
    requestId: "11111111-1111-4111-8111-111111111111",
    firstName: "Example", lastName: "Person", email: "example@example.test",
    phone: "+27 71 234 5678", role: "vendor", district: "Limpopo — Sekhukhune District Municipality", consent: true,
  };
  for (const [payload, status] of [[body, 200], [{ ...body, consent: false }, 400]] as const) {
    const req = new Request("https://example.test", {
      method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(payload),
    });
    const res = await handlePublicEarlyAccess(req, origin, deps);
    assert.equal(res.status, status);
    assert.equal(res.headers.get("access-control-allow-origin"), origin);
  }
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { handleEarlyAccess, isSameOriginSubmission, type EarlyAccessDeps } from "../lib/server/early-access.ts";
import { createLogger } from "../lib/server/log.ts";
import { triggerWhatsAppWelcome } from "../lib/server/whatsapp-welcome.ts";
import { getProvinceDistricts, SOUTH_AFRICAN_PROVINCES, SOUTH_AFRICAN_DISTRICTS } from "../lib/south-africa.ts";

test("South Africa location data covers every province and district municipality option", () => {
  assert.equal(SOUTH_AFRICAN_PROVINCES.length, 9);
  const totalDistricts = SOUTH_AFRICAN_PROVINCES.reduce(
    (total, province) => total + getProvinceDistricts(province).length,
    0,
  );
  assert.equal(totalDistricts, 52);
  assert.equal(SOUTH_AFRICAN_DISTRICTS.Limpopo.includes("Sekhukhune District Municipality"), true);
  assert.equal(getProvinceDistricts("Unknown Province").length, 0);
});

const signupRequest = {
  requestId: "11111111-1111-4111-8111-111111111111",
  firstName: "Example",
  lastName: "Person",
  email: "example@example.test",
  phone: "+27 71 234 5678",
  role: "vendor",
  district: "Limpopo — Sekhukhune District Municipality",
  consent: true,
} as const;
const signup = {
  requestId: signupRequest.requestId,
  fullName: "Example Person",
  email: signupRequest.email,
  phone: signupRequest.phone,
  role: signupRequest.role,
  district: signupRequest.district,
  consent: signupRequest.consent,
} as const;
const request = (body: string, type = "application/json") => new Request("https://example.test/api/early-access", {
  method: "POST",
  headers: { "content-type": type },
  body,
});

function harness(overrides: Partial<EarlyAccessDeps> = {}) {
  const lines: string[] = [];
  const saved: unknown[] = [];
  const deps: EarlyAccessDeps = {
    log: createLogger("test", {}, (line) => lines.push(line)),
    save: async (value) => { saved.push(value); return { saved: true, error: false }; },
    ...overrides,
  };
  return { deps, lines, saved };
}

test("early access saves validated details and does not log personal data", async () => {
  const { deps, saved, lines } = harness();
  const res = await handleEarlyAccess(request(JSON.stringify(signupRequest)), deps);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: "saved" });
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.deepEqual(saved, [signup]);
  assert.ok(!lines.join("").includes(signup.email));
});

test("early access rejects invalid input, missing consent, and excessive bodies", async () => {
  const { deps, saved } = harness();
  for (const payload of [
    { ...signupRequest, consent: false },
    { ...signupRequest, role: "admin" },
    { ...signupRequest, phone: "not-a-number" },
    { ...signupRequest, email: "invalid" },
    { ...signupRequest, firstName: "  " },
    { ...signupRequest, extra: true },
  ]) {
    assert.equal((await handleEarlyAccess(request(JSON.stringify(payload)), deps)).status, 400);
  }
  assert.equal((await handleEarlyAccess(request("{"), deps)).status, 400);
  assert.equal((await handleEarlyAccess(request(JSON.stringify(signupRequest), "text/plain"), deps)).status, 415);
  assert.equal((await handleEarlyAccess(request("x".repeat(4097)), deps)).status, 413);
  assert.equal(saved.length, 0);
});

test("early access fails explicitly on conflicts, database errors, and exceptions", async () => {
  for (const [save, status] of [
    [async () => ({ saved: false, error: false }), 409],
    [async () => ({ saved: false, error: true }), 503],
    [async () => { throw new Error("private backend details"); }, 503],
  ] as const) {
    const { deps, lines } = harness({ save });
    const res = await handleEarlyAccess(request(JSON.stringify(signupRequest)), deps);
    assert.equal(res.status, status);
    assert.ok(!lines.join("").includes("private backend details"));
    assert.ok(!(await res.text()).includes("private backend details"));
  }
});

test("signup origin check rejects cross-site and missing-origin requests", () => {
  const check = (origin?: string, site?: string) => isSameOriginSubmission(new Request("https://getitnow.org.za/api/early-access", {
    method: "POST",
    headers: { ...(origin ? { origin } : {}), ...(site ? { "sec-fetch-site": site } : {}) },
  }));
  assert.equal(check("https://getitnow.org.za", "same-origin"), true);
  assert.equal(check("https://getitnow.org.za"), true);
  assert.equal(check("https://evil.example", "cross-site"), false);
  assert.equal(check("https://getitnow.org.za", "cross-site"), false);
  assert.equal(check(), false);
  const proxied = new Request("http://localhost:3199/api/early-access", {
    method: "POST",
    headers: { origin: "https://getitnow.org.za", host: "getitnow.org.za", "x-forwarded-proto": "https", "sec-fetch-site": "same-origin" },
  });
  assert.equal(isSameOriginSubmission(proxied), true);
});

test("welcome is attempted for a new lead only and never turns a saved lead into a failure", async () => {
  let calls = 0;
  for (const [created, expected] of [[true, "failed"], [false, "not_retried"]] as const) {
    const { deps } = harness({
      save: async () => ({ saved: true, error: false, created }),
      welcome: async () => { calls++; throw new Error("provider unavailable"); },
    });
    const response = await handleEarlyAccess(request(JSON.stringify(signupRequest)), deps);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: "saved", welcome: expected });
  }
  assert.equal(calls, 1);
});

test("welcome adapter sends authenticated HTTPS request and reports failure without logging personal data", async () => {
  const lines: string[] = [];
  const log = createLogger("test", {}, (line) => lines.push(line));
  let calls = 0;
  const send: typeof fetch = async (input, init) => {
    calls++;
    assert.equal(String(input), "https://provider.test/hook");
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer secret");
    assert.deepEqual(JSON.parse(String(init?.body)), { phone: signup.phone, role: signup.role, name: signup.fullName });
    return new Response(null, { status: 202 });
  };
  assert.equal(await triggerWhatsAppWelcome(signup.phone, signup.role, signup.fullName, { url: "https://provider.test/hook", token: "secret" }, log, send), "accepted");
  assert.equal(await triggerWhatsAppWelcome(signup.phone, signup.role, signup.fullName, { url: "http://provider.test", token: "secret" }, log, send), "unavailable");
  assert.equal(await triggerWhatsAppWelcome(signup.phone, signup.role, signup.fullName, { url: undefined, token: undefined }, log, send), "unavailable");
  assert.equal(await triggerWhatsAppWelcome(signup.phone, signup.role, signup.fullName, { url: "https://provider.test/hook", token: "secret" }, log, async () => new Response(null, { status: 500 })), "failed");
  assert.equal(calls, 1);
  assert.ok(!lines.join("").includes(signup.phone));
  assert.ok(!lines.join("").includes("secret"));
});

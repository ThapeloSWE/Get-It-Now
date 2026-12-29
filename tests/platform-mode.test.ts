import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createCachedPlatformModeReader,
  getPlatformApiGateStatus,
  getPlatformMode,
  getPlatformRootGateStatus,
  isProtectedPlatformApi,
} from "../lib/server/platform-mode.ts";

test("platform mode reader caches reads and coalesces concurrent requests", async () => {
  let now = 0;
  let calls = 0;
  const readMode = createCachedPlatformModeReader(async () => {
    calls++;
    await Promise.resolve();
    return "PRODUCTION_LIVE";
  }, 100, () => now);
  const concurrent = await Promise.all([
    readMode("https://supabase.example", "anon"),
    readMode("https://supabase.example", "anon"),
  ]);
  assert.deepEqual(concurrent, ["PRODUCTION_LIVE", "PRODUCTION_LIVE"]);
  assert.equal(calls, 1);
  assert.equal(await readMode("https://supabase.example", "anon"), "PRODUCTION_LIVE");
  assert.equal(calls, 1);
  now = 101;
  assert.equal(await readMode("https://supabase.example", "anon"), "PRODUCTION_LIVE");
  assert.equal(calls, 2);
});

test("platform mode reader always defaults live for missing config, invalid responses and fetch errors", async () => {
  let fetchCalls = 0;
  const failingReader = createCachedPlatformModeReader(async () => {
    fetchCalls++;
    throw new Error("offline");
  });
  assert.equal(await failingReader("", "anon"), "PRODUCTION_LIVE");
  assert.equal(await failingReader("https://supabase.example", "anon"), "PRODUCTION_LIVE");
  assert.equal(fetchCalls, 1);

  const invalidReader = createCachedPlatformModeReader(async () => "LEGACY_MODE");
  assert.equal(await invalidReader("https://supabase.example", "anon"), "PRODUCTION_LIVE");

  const previousUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const previousKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  try {
    assert.equal(await getPlatformMode(), "PRODUCTION_LIVE");
  } finally {
    if (previousUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = previousUrl;
    if (previousKey === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = previousKey;
  }
});

test("transactional routes and root remain live without environment or database mode checks", () => {
  for (const path of ["/api/checkout", "/api/checkout/", "/api/payments/initiate", "/api/orders", "/api/orders/123", "/api/payouts", "/api/payouts/vendor", "/api/driver/payouts"]) {
    assert.equal(isProtectedPlatformApi(path), true, path);
    assert.equal(getPlatformApiGateStatus(path, "PRODUCTION_LIVE"), null, path);
  }
  assert.equal(getPlatformRootGateStatus("PRODUCTION_LIVE"), null);
  for (const path of ["/api/quote", "/api/checkout-preview", "/api/orders-old", "/orders", "/api/payouts-old", "/api/driver/payouts-old"]) {
    assert.equal(isProtectedPlatformApi(path), false, path);
  }
});

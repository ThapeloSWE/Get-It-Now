import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import {
  calculateGatewayProcessingFeeMinor,
  calculateDeliveryFeeMinor,
  calculateVendorPayoutMinor,
  calculateCustomerServiceFeeMinor,
  calculateBnplAvailable,
  checkoutBodySchema,
  handleCheckout,
  handleQuote,
  meetsCardBasketMinimum,
  type CheckoutDeps,
  type CreateOrderInput,
} from "../lib/server/checkout.ts";
import { createLogger } from "../lib/server/log.ts";
import { loadServerEnv, EnvError } from "../lib/server/env.ts";
import { getRoadRoute, RoutingError } from "../lib/server/mapbox.ts";
import { createPaymentGatewayAdapter, verifyIkhokhaHmac } from "../lib/server/payments.ts";
import { PaymentSessionError } from "../lib/server/payments.ts";

const ITEM = "11111111-1111-4111-8111-111111111111";
const body = (over: Record<string, unknown> = {}): string =>
  JSON.stringify({
    items: [{ catalog_item_id: ITEM, quantity: 2 }],
    dropoff: { latitude: -24.0, longitude: 29.8 },
    tip_minor: 500,
    provider: "ozow",
    client_request_id: "req-abcdef-1",
    ...over,
  });

const request = (payload: string, auth: string | null = "Bearer tok"): Request =>
  new Request("https://app.test/api/checkout", {
    method: "POST",
    headers: auth ? { authorization: auth } : {},
    body: payload,
  });

function deps(over: Partial<CheckoutDeps> = {}) {
  const lines: string[] = [];
  const created: CreateOrderInput[] = [];
  const quoted: Array<{ routeDistanceM: number; tipMinor: number; reverseTrip: boolean }> = [];
  const d: CheckoutDeps = {
    log: createLogger("test", {}, (l) => lines.push(l)),
    newRequestId: () => "rid",
    authenticate: async (t) => (t === "tok" ? { id: "user-1" } : null),
    listPickupPoints: async () => ({ data: [{ vendorId: "v1", latitude: -24.1, longitude: 29.7 }], error: null }),
    resolveRoute: async () => ({ distanceM: 8000, source: "mapbox-directions-v5" }),
    quoteCart: async (_items, routeDistanceM, tipMinor, _vehicle, _option, _stops, reverseTrip) => {
      quoted.push({ routeDistanceM, tipMinor, reverseTrip: reverseTrip ?? false });
      return {
        data: {
          rule_version: "2026-10-v1",
          vendor_count: 1,
          volume_l: 20,
          vehicle_class: "class_1",
          distance_m: routeDistanceM,
          items_total_minor: 5000,
          base_fee_minor: 1500,
          batching_fee_minor: 0,
          distance_fee_minor: 2600,
          delivery_fee_minor: 4100,
          tips_minor: tipMinor,
          total_minor: 9100 + tipMinor,
          vendors: [],
        },
        error: null,
      };
    },
    paymentGateway: createPaymentGatewayAdapter({
      OZOW_SITE_CODE: "TSTSTE0001",
      OZOW_PRIVATE_KEY: "ozow-private-key-1234",
    }),
    applyGatewayFee: async (_orderId, _userId, provider, rail) => {
      const base = 5000;
      const fee = calculateGatewayProcessingFeeMinor(base, provider, rail);
      return { data: { gateway_fee_minor: fee, total_minor: base + fee }, error: null };
    },
    getCheckoutRules: async () => ({ data: { card_min_basket_minor: 8000 }, error: null }),
    createOrder: async (input) => {
      created.push(input);
      return {
        data: { replayed: false, order_id: "o1", order_status: "pending_payment", payment_attempt_id: "a1",
          payment_reference: "GIx", amount_minor: 5000, currency: "ZAR", quote: { total_minor: 5000 } },
        error: null,
      };
    },
    ...over,
  };
  return { d, lines, created, quoted };
}

test("quote: authentication, request validation, and size limit", async () => {
  const { d } = deps();
  const payload = JSON.stringify({
    items: [{ catalog_item_id: ITEM, quantity: 2 }],
    dropoff: { latitude: -24, longitude: 29.8 },
    tip_minor: 100,
  });
  const request = (body: string, authorization: string | null = "Bearer tok") => new Request("https://app.test/api/quote", {
    method: "POST",
    headers: authorization ? { authorization } : {},
    body,
  });

  assert.equal((await handleQuote(request(payload, null), d)).status, 401);
  assert.equal((await handleQuote(request(payload, "Bearer invalid"), d)).status, 401);
  assert.equal((await handleQuote(request("{bad"), d)).status, 400);
  assert.equal((await handleQuote(request(JSON.stringify({ items: [], dropoff: { latitude: 0, longitude: 0 } })), d)).status, 400);
  assert.equal((await handleQuote(request(JSON.stringify({ items: [{ catalog_item_id: ITEM, quantity: 1 }], dropoff: { latitude: 0, longitude: 0 }, extra: true })), d)).status, 400);
  assert.equal((await handleQuote(request("x".repeat(20_000)), d)).status, 413);
});

test("quote: returns server pricing and expiry without creating an order", async () => {
  const { d, created, quoted } = deps();
  const response = await handleQuote(new Request("https://app.test/api/quote", {
    method: "POST",
    headers: { authorization: "Bearer tok", "content-type": "application/json" },
    body: JSON.stringify({
      items: [{ catalog_item_id: ITEM, quantity: 2 }],
      dropoff: { latitude: -24, longitude: 29.8 },
      tip_minor: 250,
    }),
  }), d);

  assert.equal(response.status, 200);
  const payload = await response.json() as {
    quote: { total_minor: number; distance_fee_minor: number; gateway_processing_fee_minor: number };
    route_source: string;
    expires_at: string;
  };
  assert.equal(payload.quote.distance_fee_minor, 2600);
  assert.equal(payload.quote.gateway_processing_fee_minor, 0);
  assert.equal(payload.quote.total_minor, 9350);
  assert.equal(payload.route_source, "mapbox-directions-v5");
  assert.ok(Date.parse(payload.expires_at) > Date.now());
  assert.deepEqual(quoted, [{ routeDistanceM: 8000, tipMinor: 250, reverseTrip: false }]);
  assert.equal(created.length, 0);
});

test("quote: reverse-trip selection is passed to authoritative pricing", async () => {
  const { d, quoted } = deps();
  const response = await handleQuote(new Request("https://app.test/api/quote", {
    method: "POST",
    headers: { authorization: "Bearer tok", "content-type": "application/json" },
    body: JSON.stringify({
      items: [{ catalog_item_id: ITEM, quantity: 1 }],
      dropoff: { latitude: -24, longitude: 29.8 },
      reverse_trip: true,
    }),
  }), d);

  assert.equal(response.status, 200);
  assert.deepEqual(quoted, [{ routeDistanceM: 8000, tipMinor: 0, reverseTrip: true }]);
});

test("quote: routing outage fails closed and never returns straight-line pricing", async () => {
  const { d, quoted } = deps({
    resolveRoute: async () => { throw new RoutingError("timeout"); },
  });
  const response = await handleQuote(new Request("https://app.test/api/quote", {
    method: "POST",
    headers: { authorization: "Bearer tok" },
    body: JSON.stringify({
      items: [{ catalog_item_id: ITEM, quantity: 2 }],
      dropoff: { latitude: -24, longitude: 29.8 },
    }),
  }), d);
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("retry-after"), "5");
  assert.equal(quoted.length, 0);
});

test("checkout: auth and validation", async () => {
  const { d } = deps();
  assert.equal((await handleCheckout(request(body(), null), d)).status, 401);
  assert.equal((await handleCheckout(request(body(), "Bearer nope"), d)).status, 401);
  assert.equal((await handleCheckout(request("{bad"), d)).status, 400);
  assert.equal((await handleCheckout(request(body({ items: [] })), d)).status, 400);
  assert.equal((await handleCheckout(request(body({ extra: 1 })), d)).status, 400);
  assert.equal((await handleCheckout(request(body({ provider: "cash" })), d)).status, 400);
  assert.equal((await handleCheckout(request(body({ provider: "stitch", rail: "card" })), d)).status, 400);
  assert.equal((await handleCheckout(request(body({ tip_minor: -1 })), d)).status, 400);
  assert.equal((await handleCheckout(request("x".repeat(20_000)), d)).status, 413);
});

test("checkout preferences validate buyer and recipient delivery details", () => {
  const requestBody = JSON.parse(body()) as Record<string, unknown>;
  const validGift = checkoutBodySchema.safeParse({
    ...requestBody,
    preferences: {
      fulfillment_mode: "delivery",
      handover_preference: "gate",
      cutlery_opt_in: false,
      dropoff_address: "",
      dropoff_landmark: "Red gate opposite the clinic",
      is_gift_order: true,
      recipient_name: "Recipient",
      recipient_phone: "+27 71 234 5678",
    },
  });
  assert.equal(validGift.success, true);

  const missingRecipient = checkoutBodySchema.safeParse({
    ...requestBody,
    preferences: { is_gift_order: true, dropoff_landmark: "Near the clinic" },
  });
  assert.equal(missingRecipient.success, false);

  const invalidPhone = checkoutBodySchema.safeParse({
    ...requestBody,
    preferences: { is_gift_order: true, recipient_name: "Recipient", recipient_phone: "123" },
  });
  assert.equal(invalidPhone.success, false);

  const buyerWithRecipient = checkoutBodySchema.safeParse({
    ...requestBody,
    preferences: { is_gift_order: false, recipient_name: "Unexpected", recipient_phone: "+27712345678" },
  });
  assert.equal(buyerWithRecipient.success, false);
});

test("checkout: routing failure returns 503 and never creates an order", async () => {
  for (const code of ["timeout", "network", "auth", "rate_limited", "upstream_status", "invalid_response"] as const) {
    const { d, created } = deps({ resolveRoute: async () => { throw new RoutingError(code); } });
    const res = await handleCheckout(request(body()), d);
    assert.equal(res.status, 503, code);
    assert.equal(res.headers.get("retry-after"), "5");
    assert.equal(created.length, 0);
  }
  const { d } = deps({ resolveRoute: async () => { throw new RoutingError("no_route"); } });
  assert.equal((await handleCheckout(request(body()), d)).status, 422);
});

test("checkout: success, replay, and database error mapping", async () => {
  const ok = deps();
  const res = await handleCheckout(request(body()), ok.d);
  assert.equal(res.status, 201);
  assert.equal(ok.created[0]?.routeDistanceM, 8000);
  assert.equal(ok.created[0]?.customerId, "user-1");
  const json = (await res.json()) as Record<string, unknown>;
  assert.equal(json.order_id, "o1");
  assert.ok(!ok.lines.join("").includes("29.8"));

  const replay = deps({
    createOrder: async () => ({
      data: {
        replayed: true,
        order_id: "o1",
        payment_reference: "GIx",
        amount_minor: 5000,
        currency: "ZAR",
        quote: { total_minor: 5000 },
      },
      error: null,
    }),
  });

  test("checkout: requires collection details and forwards verified age and reverse-trip data", async () => {
    const { d, created } = deps();
    assert.equal((await handleCheckout(request(body({ reverse_trip: true })), d)).status, 400);

    const response = await handleCheckout(request(body({
      reverse_trip: true,
      collection_count: 4,
      collection_notes: "Blue crate by the gate",
      age_verified: true,
    })), d);
    assert.equal(response.status, 201);
    assert.equal(created[0]?.reverseTrip, true);
    assert.equal(created[0]?.collectionCount, 4);
    assert.equal(created[0]?.collectionNotes, "Blue crate by the gate");
    assert.equal(created[0]?.ageVerified, true);
  });
  assert.equal((await handleCheckout(request(body()), replay.d)).status, 200);

  const mapping: Array<[string, number]> = [
    ["item_unavailable", 409], ["vendor_not_routable", 422], ["customer_not_found", 403], ["weird", 500],
  ];
  for (const [message, status] of mapping) {
    const { d } = deps({ createOrder: async () => ({ data: null, error: { message } }) });
    assert.equal((await handleCheckout(request(body()), d)).status, status, message);
  }
  const none = deps({ listPickupPoints: async () => ({ data: [], error: null }) });
  assert.equal((await handleCheckout(request(body()), none.d)).status, 409);
});

test("checkout: wallet split settles the remainder or confirms a fully covered order", async () => {
  const debits: Array<{ userId: string; amountMinor: number; reference: string }> = [];
  const partial = deps({
    applyWalletDebit: async (userId, amountMinor, reference) => {
      debits.push({ userId, amountMinor, reference });
      return { data: { amount_due_minor: 4000 }, error: null };
    },
    confirmWalletPayment: async () => ({ data: { ok: true }, error: null }),
  });
  const partialResponse = await handleCheckout(request(body({ wallet_applied_minor: 1000 })), partial.d);
  assert.equal(partialResponse.status, 201, await partialResponse.clone().text());
  const partialPayload = await partialResponse.json() as Record<string, unknown>;
  assert.equal(partialPayload.amount_minor, 4000);
  assert.equal(partialPayload.wallet_applied_minor, 1000);
  assert.equal(debits[0]?.userId, "user-1");
  assert.equal(debits[0]?.amountMinor, 1000);
  assert.equal(debits[0]?.reference, "GIx");

  const fullyCovered = deps({
    applyWalletDebit: async (_userId, _amountMinor, _reference) => ({
      data: { amount_due_minor: 0 },
      error: null,
    }),
    confirmWalletPayment: async () => ({ data: { ok: true }, error: null }),
  });
  const walletResponse = await handleCheckout(request(body({ wallet_applied_minor: 5000 })), fullyCovered.d);
  assert.equal(walletResponse.status, 201);
  const walletPayload = await walletResponse.json() as Record<string, unknown>;
  assert.equal(walletPayload.payment_status, "paid_escrow");
  assert.equal(walletPayload.payment_url, null);
});

test("locked delivery rates, sub-R50 fee, and payout thresholds use exact minor units", () => {
  assert.equal(calculateDeliveryFeeMinor(2000, "walker"), 1400);
  assert.equal(calculateDeliveryFeeMinor(2000, "bicycle"), 1600);
  assert.equal(calculateDeliveryFeeMinor(2000, "e_bike"), 1600);
  assert.equal(calculateDeliveryFeeMinor(2000, "motorbike"), 1900);
  assert.equal(calculateDeliveryFeeMinor(2000, "car"), 2600);
  assert.equal(calculateDeliveryFeeMinor(2000, "bakkie"), 10400);
  assert.equal(calculateDeliveryFeeMinor(2000, "truck"), 25400);
  assert.equal(calculateDeliveryFeeMinor(1, "bicycle"), 1400);
  assert.equal(calculateDeliveryFeeMinor(0, "bicycle", 2), 2200);
  assert.equal(calculateCustomerServiceFeeMinor(3500), 100);
  assert.equal(calculateCustomerServiceFeeMinor(4400), 100);
  assert.equal(calculateCustomerServiceFeeMinor(4500), 0);
  assert.equal(calculateCustomerServiceFeeMinor(5000), 0);
  assert.equal(calculateCustomerServiceFeeMinor(4350, "48h"), 0);
  const bicycle = calculateVendorPayoutMinor(5000, "weekly");
  assert.equal(bicycle.vendorPayoutMinor, 5000);
  assert.equal(bicycle.shelfMarkupMinor, 600);
  const fast = calculateVendorPayoutMinor(5000, "48h");
  assert.equal(fast.vendorPayoutMinor, 5000);
  assert.equal(fast.shelfMarkupMinor, 750);
  assert.equal(calculateBnplAvailable(9999), false);
  assert.equal(calculateBnplAvailable(10000), true);

});

test("iKhokha webhook HMAC uses a timing-safe signature", () => {
  const secret = "ikhokha-test-secret-32-characters";
  const raw = JSON.stringify({ reference: "GItest123", amountMinor: 6500, status: "paid" });
  const signature = createHmac("sha256", secret).update(raw, "utf8").digest("hex");
  assert.equal(verifyIkhokhaHmac(raw, `sha256=${signature}`, secret), true);
  assert.equal(verifyIkhokhaHmac(raw, "0".repeat(64), secret), false);
});

test("checkout fees and card minimum use exact minor-unit thresholds", () => {
  assert.equal(calculateGatewayProcessingFeeMinor(1, "ozow", "instant_eft"), 0);
  assert.equal(calculateGatewayProcessingFeeMinor(10_000, "ozow", "payshap"), 0);
  assert.equal(calculateGatewayProcessingFeeMinor(10_000, "stitch", "card"), 0);
  assert.equal(meetsCardBasketMinimum(7_999, 8_000), false);
  assert.equal(meetsCardBasketMinimum(8_000, 8_000), true);
  assert.equal(meetsCardBasketMinimum(Number.NaN, 8_000), false);
});

const okDirections = (distance: number) => ({ code: "Ok", routes: [{ distance }] });
const json = (payload: unknown, status = 200): Response =>
  new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
const opts = (fetchImpl: typeof fetch, timeoutMs = 200) => ({ accessToken: "pk.test", timeoutMs, fetchImpl });
const P1 = { latitude: -24.1, longitude: 29.7 };
const P2 = { latitude: -24.2, longitude: 29.75 };
const DROP = { latitude: -24.0, longitude: 29.8 };

test("legacy payment test-mode settings cannot produce a simulated approval", async () => {
  const adapter = createPaymentGatewayAdapter({
    PAYMENTS_TEST_MODE: "true",
    NODE_ENV: "development",
  });
  await assert.rejects(
    adapter.createSession({
    provider: "ozow",
    rail: "instant_eft",
    reference: "GItest123",
    amountMinor: 5000,
    currency: "ZAR",
    successUrl: "https://example.test/checkout/success",
    cancelUrl: "https://example.test/checkout/cancel",
    failureUrl: "https://example.test/checkout/cancel",
    notifyUrl: "https://example.test/api/payment-webhook?provider=ozow",
    }),
    (error: unknown) => error instanceof PaymentSessionError && error.code === "provider_not_configured",
  );
});

test("Ozow creates a live signed redirect and rejects missing credentials", async () => {
  const input = {
    provider: "ozow" as const,
    rail: "instant_eft" as const,
    reference: "GItest123",
    amountMinor: 5000,
    currency: "ZAR",
    successUrl: "https://example.test/checkout/return?reference=GItest123",
    cancelUrl: "https://example.test/checkout/cancel",
    failureUrl: "https://example.test/checkout/cancel",
    notifyUrl: "https://example.test/api/payments/webhook/ozow",
  };
  const adapter = createPaymentGatewayAdapter({
    OZOW_SITE_CODE: "TSTSTE0001",
    OZOW_PRIVATE_KEY: "ozow-private-key-1234",
  });
  const session = await adapter.createSession(input);
  const redirect = new URL(session.paymentUrl);
  assert.equal(redirect.origin, "https://pay.ozow.com");
  assert.equal(redirect.searchParams.get("IsTest"), "false");
  assert.match(redirect.searchParams.get("HashCheck") ?? "", /^[0-9a-f]{128}$/);
  assert.equal(session.mode, "live");

  await assert.rejects(
    createPaymentGatewayAdapter({}).createSession(input),
    (error: unknown) => error instanceof PaymentSessionError && error.code === "provider_not_configured",
  );
});

test("Stitch obtains a client token and creates a hosted card payment request", async () => {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    if (url === "https://secure.stitch.money/connect/token") {
      return json({ access_token: "client-token" });
    }
    return json({
      data: {
        clientPaymentInitiationRequestCreate: {
          paymentInitiationRequest: { url: "https://secure.stitch.money/connect/payment-request/request-id" },
        },
      },
    });
  }) as typeof fetch;
  const adapter = createPaymentGatewayAdapter({
    STITCH_CLIENT_ID: "client-id",
    STITCH_CLIENT_SECRET: "client-secret",
  }, fetcher);
  const session = await adapter.createSession({
    provider: "stitch",
    rail: "card",
    reference: "GItest123",
    amountMinor: 12345,
    currency: "ZAR",
    successUrl: "https://example.test/checkout/return?reference=GItest123",
    cancelUrl: "https://example.test/checkout/cancel",
    failureUrl: "https://example.test/checkout/cancel",
    notifyUrl: "https://example.test/api/payments/webhook/stitch",
  });
  const redirect = new URL(session.paymentUrl);
  assert.equal(redirect.origin, "https://secure.stitch.money");
  assert.equal(redirect.searchParams.get("redirect_uri"), "https://example.test/checkout/return?reference=GItest123");
  assert.equal(redirect.searchParams.get("failure_redirect_uri"), "https://example.test/checkout/cancel");
  assert.equal(calls.length, 2);
  assert.equal(calls[1]?.init?.headers && new Headers(calls[1].init.headers).get("authorization"), "Bearer client-token");
  const request = JSON.parse(String(calls[1]?.init?.body)) as {
    variables: { amount: { quantity: number; currency: string }; externalReference: string };
  };
  assert.deepEqual(request.variables.amount, { quantity: 123.45, currency: "ZAR" });
  assert.equal(request.variables.externalReference, "GItest123");
});

test("mapbox: single pickup uses directions and rounds distance", async () => {
  const urls: string[] = [];
  const f = (async (url: string) => { urls.push(url); return json(okDirections(8000.6)); }) as unknown as typeof fetch;
  const r = await getRoadRoute([P1], DROP, opts(f));
  assert.deepEqual(r, { distanceM: 8001, source: "mapbox-directions-v5" });
  assert.equal(urls.length, 1);
  assert.ok(urls[0]?.includes("overview=false"));
});

test("mapbox: failures raise RoutingError, never a straight-line fallback", async () => {
  const cases: Array<[string, () => Promise<Response>, string]> = [
    ["429", async () => json({ message: "x" }, 429), "rate_limited"],
    ["401", async () => json({ message: "x" }, 401), "auth"],
    ["500", async () => json({}, 500), "upstream_status"],
    ["NoRoute", async () => json({ code: "NoRoute" }), "no_route"],
    ["bad json", async () => new Response("<html>", { status: 200 }), "invalid_response"],
    ["no routes", async () => json({ code: "Ok", routes: [] }), "invalid_response"],
    ["too far", async () => json(okDirections(250_000)), "out_of_range"],
    ["network", async () => { throw new TypeError("fetch failed https://api.mapbox.com?access_token=pk.test"); }, "network"],
  ];
  for (const [name, fn, code] of cases) {
    await assert.rejects(
      getRoadRoute([P1], DROP, opts((async () => fn()) as unknown as typeof fetch)),
      (e: unknown) => e instanceof RoutingError && e.code === code && !e.message.includes("pk.test"),
      name,
    );
  }
});

test("mapbox: timeout aborts the request", async () => {
  const f = ((_url: string, init?: RequestInit) =>
    new Promise<Response>((_res, rej) => {
      init?.signal?.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError")));
    })) as unknown as typeof fetch;
  await assert.rejects(
    getRoadRoute([P1], DROP, opts(f, 50)),
    (e: unknown) => e instanceof RoutingError && e.code === "timeout",
  );
});

test("mapbox: multiple pickups choose the shortest order via matrix", async () => {
  // index 0=P1, 1=P2, 2=drop. P2 first then P1 is shorter overall.
  const distances = [
    [0, 5000, 1000],
    [5000, 0, 9000],
    [1000, 9000, 0],
  ];
  const urls: string[] = [];
  const f = (async (url: string) => {
    urls.push(url);
    return url.includes("directions-matrix") ? json({ code: "Ok", distances }) : json(okDirections(12345));
  }) as unknown as typeof fetch;
  const r = await getRoadRoute([P1, P2], DROP, opts(f));
  assert.equal(r.distanceM, 12345);
  assert.equal(r.source, "mapbox-directions-v5+matrix-v1");
  const directions = urls.find((u) => u.includes("/directions/v5/")) ?? "";
  const coords = directions.split("/driving/")[1]?.split("?")[0] ?? "";
  assert.ok(coords.startsWith("29.750000,-24.200000;29.700000,-24.100000"), coords);

  await assert.rejects(
    getRoadRoute(new Array(9).fill(P1) as typeof P1[], DROP, opts(f)),
    (e: unknown) => e instanceof RoutingError && e.code === "too_many_pickups",
  );
});

test("env: reports all problems without values", () => {
  const good = {
    NEXT_PUBLIC_SUPABASE_URL: "https://x.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "k".repeat(30),
    MAPBOX_ACCESS_TOKEN: "pk." + "a".repeat(30),
  };
  assert.equal(loadServerEnv(good).mapboxTimeoutMs, 4000);
  try {
    loadServerEnv({ SUPABASE_SERVICE_ROLE_KEY: "secretval", MAPBOX_ACCESS_TOKEN: "bad", MAPBOX_TIMEOUT_MS: "5" });
    assert.fail();
  } catch (e) {
    assert.ok(e instanceof EnvError);
    assert.equal(e.problems.length, 4);
    assert.ok(!e.message.includes("secretval"));
  }
});

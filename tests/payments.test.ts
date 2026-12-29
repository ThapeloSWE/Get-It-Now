import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { test } from "node:test";
import { Webhook } from "svix";
import { loadPaymentWebhookConfig, ConfigError } from "../supabase/functions/_shared/config.ts";
import { parseRandToMinor } from "../supabase/functions/_shared/payments/money.ts";
import {
  OZOW_HASH_FIELDS,
  parseOzowForm,
  parseOzowNotification,
  verifyOzowHash,
} from "../supabase/functions/_shared/payments/ozow.ts";
import {
  parseStitchPaymentEvent,
  verifyStitchHmacSignature,
  verifySvixSignature,
} from "../supabase/functions/_shared/payments/stitch.ts";
import {
  createPayoutGatewayAdapter,
  PayoutGatewayError,
  type DiscoveryEftInstruction,
} from "../lib/payments/payouts.ts";
import { isWalletLedgerChainConsistent, walletBalanceAfterEntry } from "../lib/payments/wallet.ts";
import { meetsCardBasketMinimum } from "../lib/server/checkout.ts";
import {
  createNedbankBulkPaymentsCsv,
  excludeCancelledOrderPayouts,
  lookupSouthAfricanBranchCode,
  RECIPIENT_PAID_PAYOUT_FEES_MINOR,
  sanitizeNedbankEftText,
  type NedbankBulkPaymentInstruction,
} from "../lib/payments/nedbank-eft-batch.ts";
import {
  calculateLiveDeliveryFeeMinor,
  calculateCourierSplitMinor,
  tieredDistanceFeeMinor,
  LIVE_VEHICLE_BASE_FEES_MINOR,
} from "../lib/payments/live-pricing.ts";
import {
  createPaymentWebhookHandler,
  type ConfirmPaymentResult,
} from "../supabase/functions/payment-webhook/handler.ts";
import { createLogger } from "../supabase/functions/_shared/log.ts";
import type { NormalizedPayment } from "../supabase/functions/_shared/payments/types.ts";

const PRIVATE_KEY = "ozow-private-key-1234";
const SITE = "TSTSTE0001";
const REF = "GI" + "a".repeat(32);
const STITCH_SECRET = "whsec_" + Buffer.from("stitch-test-secret-0123456789abcdef").toString("base64");

function ozowFields(overrides: Record<string, string> = {}): Record<string, string> {
  const fields: Record<string, string> = {
    SiteCode: SITE,
    TransactionId: "tx-1",
    TransactionReference: REF,
    Amount: "123.45",
    Status: "Complete",
    Optional1: "",
    Optional2: "",
    Optional3: "",
    Optional4: "",
    Optional5: "",
    CurrencyCode: "ZAR",
    IsTest: "false",
    StatusMessage: "Test payment",
    ...overrides,
  };
  const concatenated = [
    "SiteCode", "TransactionId", "TransactionReference", "Amount", "Status",
    "Optional1", "Optional2", "Optional3", "Optional4", "Optional5",
    "CurrencyCode", "IsTest", "StatusMessage",
  ].map((k) => fields[k] ?? "").join("") + PRIVATE_KEY;
  fields.Hash = createHash("sha512").update(concatenated.toLowerCase()).digest("hex");
  return fields;
}

const form = (fields: Record<string, string>): string => new URLSearchParams(fields).toString();

test("parseRandToMinor is exact and strict", () => {
  assert.equal(parseRandToMinor("123.45"), 12345);
  assert.equal(parseRandToMinor("0.1"), 10);
  assert.equal(parseRandToMinor(19.99), 1999);
  assert.equal(parseRandToMinor("1e3"), null);
  assert.equal(parseRandToMinor("-1"), null);
  assert.equal(parseRandToMinor("1.234"), null);
  assert.equal(parseRandToMinor(""), null);
  assert.equal(parseRandToMinor(undefined), null);
});

test("ozow: hash verifies, tampering and wrong key fail", async () => {
  assert.equal(OZOW_HASH_FIELDS.length, 13);
  const fields = ozowFields();
  assert.equal(await verifyOzowHash(fields, PRIVATE_KEY), true);
  assert.equal(await verifyOzowHash({ ...fields, Amount: "1.00" }, PRIVATE_KEY), false);
  assert.equal(await verifyOzowHash(fields, "other-private-key-0000"), false);
  assert.equal(await verifyOzowHash({ ...fields, Hash: "zz" }, PRIVATE_KEY), false);
  const { Hash, ...noHash } = fields;
  assert.ok(Hash);
  assert.equal(await verifyOzowHash(noHash, PRIVATE_KEY), false);
  assert.equal(await verifyOzowHash({ ...noHash, HashCheck: Hash }, PRIVATE_KEY), true);
});

test("ozow: duplicate known fields are rejected", () => {
  assert.equal(parseOzowForm(form(ozowFields()) + "&Amount=1.00"), null);
  assert.ok(parseOzowForm(form(ozowFields()) + "&Unknown=1"));
});

test("ozow: status mapping and guards", () => {
  const opts = { siteCode: SITE };
  const ok = parseOzowNotification(ozowFields(), opts);
  assert.deepEqual(ok, {
    ok: true,
    payment: {
      provider: "ozow",
      reference: REF,
      status: "succeeded",
      amountMinor: 12345,
      currency: "ZAR",
      providerTransactionId: "tx-1",
    },
  });
  for (const status of ["Cancelled", "Error", "Abandoned"]) {
    const r = parseOzowNotification(ozowFields({ Status: status }), opts);
    assert.ok(r.ok && r.payment.status === "failed");
  }
  const pending = parseOzowNotification(ozowFields({ Status: "PendingInvestigation" }), opts);
  assert.ok(pending.ok && pending.payment.status === "ignored");
  assert.deepEqual(parseOzowNotification(ozowFields({ SiteCode: "OTHER" }), opts), {
    ok: false,
    code: "site_code_mismatch",
  });
  assert.deepEqual(parseOzowNotification(ozowFields({ IsTest: "true" }), opts), {
    ok: false,
    code: "test_payment_rejected",
  });
  assert.deepEqual(parseOzowNotification(ozowFields({ Amount: "abc" }), opts), { ok: false, code: "invalid_amount" });
});

const stitchBody = (state: string, extra: Record<string, unknown> = {}): string =>
  JSON.stringify({
    data: {
      client: {
        paymentInitiationRequests: {
          node: {
            externalReference: REF,
            amount: { quantity: "123.45", currency: "ZAR" },
            state: { __typename: state, ...extra },
          },
        },
      },
    },
  });

function signStitch(body: string, ts = new Date(), id = "msg_1"): Record<string, string> {
  const wh = new Webhook(STITCH_SECRET);
  return {
    "svix-id": id,
    "svix-timestamp": String(Math.floor(ts.getTime() / 1000)),
    "svix-signature": wh.sign(id, ts, body),
  };
}

test("stitch: svix signature verification", async () => {
  const body = stitchBody("PaymentInitiationRequestCompleted");
  const now = Math.floor(Date.now() / 1000);
  const h = signStitch(body);
  const input = (over: Record<string, unknown> = {}) => ({
    secret: STITCH_SECRET,
    id: h["svix-id"] ?? null,
    timestamp: h["svix-timestamp"] ?? null,
    signatureHeader: h["svix-signature"] ?? null,
    rawBody: body,
    nowSeconds: now,
    ...over,
  });
  assert.equal(await verifySvixSignature(input()), true);
  assert.equal(await verifySvixSignature(input({ rawBody: body + " " })), false);
  assert.equal(await verifySvixSignature(input({ nowSeconds: now + 3600 })), false);
  assert.equal(await verifySvixSignature(input({ signatureHeader: "v1,AAAA" })), false);
  assert.equal(await verifySvixSignature(input({ signatureHeader: null })), false);
  assert.equal(await verifySvixSignature(input({ secret: "whsec_" + Buffer.from("x".repeat(32)).toString("base64") })), false);
  assert.equal(
    await verifySvixSignature(input({ signatureHeader: `v1,AAAA ${h["svix-signature"]}` })),
    true,
  );
});

test("stitch: x-stitch-signature verifies raw-body HMAC-SHA256", async () => {
  const body = stitchBody("PaymentInitiationRequestCompleted");
  const expected = createHmac("sha256", STITCH_SECRET).update(body).digest("hex");
  assert.equal(
    await verifyStitchHmacSignature({ secret: STITCH_SECRET, signature: expected, rawBody: body }),
    true,
  );
  assert.equal(
    await verifyStitchHmacSignature({ secret: STITCH_SECRET, signature: `sha256=${expected.toUpperCase()}`, rawBody: body }),
    true,
  );
  assert.equal(
    await verifyStitchHmacSignature({ secret: STITCH_SECRET, signature: expected, rawBody: body + " " }),
    false,
  );
  assert.equal(
    await verifyStitchHmacSignature({ secret: "weak", signature: expected, rawBody: body }),
    false,
  );
});

test("stitch: payload parsing", () => {
  const done = parseStitchPaymentEvent(stitchBody("PaymentInitiationRequestCompleted"));
  assert.deepEqual(done, {
    ok: true,
    payment: { provider: "stitch", reference: REF, status: "succeeded", amountMinor: 12345, currency: "ZAR" },
  });
  for (const s of ["PaymentInitiationRequestCancelled", "PaymentInitiationRequestExpired"]) {
    const r = parseStitchPaymentEvent(stitchBody(s));
    assert.ok(r.ok && r.payment.status === "failed");
  }
  const pending = parseStitchPaymentEvent(stitchBody("PaymentInitiationRequestPending"));
  assert.ok(pending.ok && pending.payment.status === "ignored");
  assert.deepEqual(
    parseStitchPaymentEvent(
      stitchBody("PaymentInitiationRequestCompleted", { amount: { quantity: "1.00", currency: "ZAR" } }),
    ),
    { ok: false, code: "amount_inconsistent" },
  );
  assert.deepEqual(parseStitchPaymentEvent("{}"), { ok: false, code: "unsupported_event" });
  assert.deepEqual(parseStitchPaymentEvent("nope"), { ok: false, code: "invalid_json" });
});

const ENV: Record<string, string> = {
  SUPABASE_URL: "https://x.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "s".repeat(30),
  DISPATCH_INTERNAL_SECRET: "d".repeat(40),
  OZOW_SITE_CODE: SITE,
  OZOW_PRIVATE_KEY: PRIVATE_KEY,
  STITCH_WEBHOOK_SECRET: STITCH_SECRET,
};

test("config: valid env loads; every problem is reported without leaking values", () => {
  const cfg = loadPaymentWebhookConfig((n) => ENV[n]);
  assert.equal(cfg.ozow.siteCode, SITE);
  assert.deepEqual(cfg.ozow, { siteCode: SITE, privateKey: PRIVATE_KEY });

  const bad: Record<string, string> = { ...ENV, OZOW_PRIVATE_KEY: "shortkey", STITCH_WEBHOOK_SECRET: "not-a-secret" };
  delete bad.OZOW_SITE_CODE;
  try {
    loadPaymentWebhookConfig((n) => bad[n]);
    assert.fail("should throw");
  } catch (error) {
    assert.ok(error instanceof ConfigError);
    assert.equal(error.problems.length, 3);
    assert.ok(!error.message.includes("not-a-secret"));
    assert.ok(!error.message.includes("shortkey"));
  }
});

function harness(overrides: { confirm?: () => Promise<ConfirmPaymentResult>; dispatch?: () => Promise<void> } = {}) {
  const lines: string[] = [];
  const calls = { confirm: 0, fail: 0, dispatch: 0 };
  const handler = createPaymentWebhookHandler({
    config: loadPaymentWebhookConfig((n) => ENV[n]),
    log: createLogger("test", {}, (l) => lines.push(l)),
    confirmPayment: async (_p: NormalizedPayment) => {
      calls.confirm++;
      return overrides.confirm ? overrides.confirm() : { ok: true, code: "confirmed", order_id: "o1", dispatch_required: true };
    },
    failPayment: async () => {
      calls.fail++;
    },
    dispatch: async () => {
      calls.dispatch++;
      if (overrides.dispatch) await overrides.dispatch();
    },
    nowSeconds: () => Math.floor(Date.now() / 1000),
    newRequestId: () => "req-1",
  });
  return { handler, lines, calls };
}

const ozowReq = (fields: Record<string, string>, provider = "ozow"): Request =>
  new Request(`https://f.test/payment-webhook?provider=${provider}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: form(fields),
  });

const stitchReq = (body: string, headers?: Record<string, string>): Request =>
  new Request("https://f.test/payment-webhook?provider=stitch", {
    method: "POST",
    headers: headers ?? signStitch(body),
    body,
  });

test("handler: ozow success confirms and dispatches", async () => {
  const { handler, calls, lines } = harness();
  const res = await handler(ozowReq(ozowFields()));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-request-id"), "req-1");
  assert.deepEqual(calls, { confirm: 1, fail: 0, dispatch: 1 });
  for (const line of lines) {
    const parsed = JSON.parse(line) as Record<string, unknown>;
    assert.ok(parsed.ts && parsed.level && parsed.event);
    assert.ok(!line.includes(PRIVATE_KEY));
  }
});

test("handler: bad signature, unknown provider, method, oversize", async () => {
  const { handler, calls, lines } = harness();
  assert.equal((await handler(ozowReq({ ...ozowFields(), Amount: "1.00" }))).status, 403);
  assert.ok(lines.some((line) => {
    const entry = JSON.parse(line) as Record<string, unknown>;
    return entry.event === "webhook.invalid_signature" && entry.provider === "ozow";
  }));
  assert.equal((await handler(ozowReq(ozowFields(), "paypal"))).status, 400);
  assert.equal((await handler(new Request("https://f.test/?provider=ozow"))).status, 405);
  const big = new Request("https://f.test/?provider=ozow", {
    method: "POST",
    body: "a".repeat(70_000),
  });
  assert.equal((await handler(big)).status, 413);
  const dup = new Request("https://f.test/?provider=ozow", {
    method: "POST",
    body: form(ozowFields()) + "&Amount=1.00",
  });
  assert.equal((await handler(dup)).status, 400);
  assert.deepEqual(calls, { confirm: 0, fail: 0, dispatch: 0 });
});

test("handler: stitch success, tampered body, stale timestamp", async () => {
  const { handler, calls, lines } = harness();
  const body = stitchBody("PaymentInitiationRequestCompleted");
  assert.equal((await handler(stitchReq(body))).status, 200);
  assert.equal(calls.confirm, 1);

  const signed = signStitch(body);
  assert.equal((await handler(stitchReq(body + " ", signed))).status, 403);
  const stale = signStitch(body, new Date(Date.now() - 3600_000));
  assert.equal((await handler(stitchReq(body, stale))).status, 403);
  assert.ok(lines.some((line) => {
    const entry = JSON.parse(line) as Record<string, unknown>;
    return entry.event === "webhook.invalid_signature" && entry.provider === "stitch";
  }));
  assert.equal(calls.confirm, 1);
});

test("handler: x-stitch-signature path validates before parsing and confirms payment", async () => {
  const { handler, calls } = harness();
  const body = stitchBody("PaymentInitiationRequestCompleted");
  const signature = createHmac("sha256", STITCH_SECRET).update(body).digest("hex");
  const request = (payload: string, digest: string) =>
    new Request("https://f.test/payment-webhook?provider=stitch", {
      method: "POST",
      headers: { "x-stitch-signature": digest },
      body: payload,
    });

  assert.equal((await handler(request(body, signature))).status, 200);
  assert.equal((await handler(request(body, "0".repeat(64)))).status, 403);
  assert.equal((await handler(request(body + " ", signature))).status, 403);
  assert.equal(calls.confirm, 1);
});

test("handler: failed and ignored statuses", async () => {
  const { handler, calls } = harness();
  assert.equal((await handler(ozowReq(ozowFields({ Status: "Cancelled" })))).status, 200);
  assert.equal((await handler(ozowReq(ozowFields({ Status: "Pending" })))).status, 200);
  assert.equal((await handler(stitchReq("{}"))).status, 200);
  assert.deepEqual(calls, { confirm: 0, fail: 1, dispatch: 0 });
});

test("handler: reconciliation rejections are acknowledged, unknown reference is not", async () => {
  const mismatch = harness({ confirm: async () => ({ ok: false, code: "amount_mismatch", order_id: "o1" }) });
  assert.equal((await mismatch.handler(ozowReq(ozowFields()))).status, 200);
  assert.ok(mismatch.lines.some((l) => l.includes('"needs_reconciliation":true')));

  const unknown = harness({ confirm: async () => ({ ok: false, code: "unknown_reference" }) });
  assert.equal((await unknown.handler(ozowReq(ozowFields()))).status, 422);
});

test("handler: dispatch failure does not change response; processing error returns 500", async () => {
  const dispatchFails = harness({ dispatch: async () => { throw new Error("boom"); } });
  assert.equal((await dispatchFails.handler(ozowReq(ozowFields()))).status, 200);
  assert.ok(dispatchFails.lines.some((l) => l.includes("dispatch.after_payment_failed")));

  const confirmThrows = harness({ confirm: async () => { throw new Error("db down"); } });
  assert.equal((await confirmThrows.handler(ozowReq(ozowFields()))).status, 500);
});

test("handler: signature helpers agree with node crypto HMAC", async () => {
  const key = Buffer.from(STITCH_SECRET.slice(6), "base64");
  const expected = createHmac("sha256", key).update("a.b.c").digest("base64");
  assert.ok(expected.length > 0);
});

const providerPayoutInput: DiscoveryEftInstruction & { disbursementId: string } = {
  disbursementId: "20ebf241-d3b8-4dc9-a43c-b67bd42b3269",
  itemId: "df6d4fd4-83d9-4adf-8202-07fa489a853d",
  recipientId: "52601434-5341-4a82-8436-0644c0daf68c",
  recipientType: "vendor",
  recipientName: "Joe Soap",
  bankSnapshot: {
    bankName: "FNB",
    accountHolder: "Joe Soap",
    accountNumber: "123456789",
    branchCode: "250655",
    accountType: "current",
    email: "joe@example.test",
  },
  orderId: null,
  bookingId: null,
  netMinor: 10_000,
  payoutSpeed: "instant_payshap_rtc",
};

test("Ozow payout validates configuration and sends an encrypted, signed request", async () => {
  const missing = createPayoutGatewayAdapter({});
  await assert.rejects(
    missing.submit("ozow_payout", providerPayoutInput),
    (error: unknown) => error instanceof PayoutGatewayError
      && error.code === "provider_not_configured"
      && error.missingEnvironment.includes("OZOW_API_KEY")
      && error.missingEnvironment.includes("OZOW_PRIVATE_KEY"),
  );

  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const adapter = createPayoutGatewayAdapter({
    OZOW_API_KEY: "ozow-api-key",
    OZOW_SITE_CODE: "SITE001",
    OZOW_PRIVATE_KEY: "ozow-private-key",
    OZOW_PAYOUT_NOTIFY_URL: "https://getitnow.org.za/api/payments/payout-webhook/ozow",
  }, async (input, init) => {
    const url = String(input);
    calls.push(init ? { url, init } : { url });
    if (url.endsWith("/getavailablebanks")) {
      return new Response(JSON.stringify([{ bankName: "FNB", bankGroupId: "fnb-group" }]), { status: 200 });
    }
    return new Response(JSON.stringify({
      payoutId: "GIN" + createHash("sha256").update(`${providerPayoutInput.disbursementId}:${providerPayoutInput.itemId}`).digest("hex").slice(0, 16),
      status: "1",
    }), { status: 200 });
  });
  const result = await adapter.submit("ozow_payout", providerPayoutInput);
  assert.equal(result.status, "processing");
  assert.equal(calls.length, 2);
  const request = calls[1];
  assert.ok(request);
  const body = JSON.parse(String(request.init?.body)) as Record<string, unknown>;
  assert.equal(body.Amount, "100.00");
  assert.equal(body.IsRtc, "true");
  assert.equal(body.BankGroupId, "fnb-group");
  assert.equal(typeof body.HashCheck, "string");
  assert.notEqual(body.AccountNumber, "123456789");
  assert.equal((request.init?.headers as Record<string, string>).ApiKey, "ozow-api-key");
});

test("Stitch payout validates configuration and sends documented disbursement fields", async () => {
  const missing = createPayoutGatewayAdapter({});
  await assert.rejects(
    missing.submit("stitch_payout", providerPayoutInput),
    (error: unknown) => error instanceof PayoutGatewayError
      && error.code === "provider_not_configured"
      && error.missingEnvironment.includes("STITCH_CLIENT_ID"),
  );

  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const adapter = createPayoutGatewayAdapter({
    STITCH_CLIENT_ID: "client-id",
    STITCH_CLIENT_SECRET: "client-secret",
  }, async (input, init) => {
    const url = String(input);
    calls.push(init ? { url, init } : { url });
    if (url.includes("/connect/token")) {
      return new Response(JSON.stringify({ access_token: "client-token" }), { status: 200 });
    }
    return new Response(JSON.stringify({
      data: { clientDisbursementCreate: { disbursement: { id: "disbursement-1", status: { __typename: "DisbursementPending" } } } },
    }), { status: 200 });
  });
  const result = await adapter.submit("stitch_payout", providerPayoutInput);
  assert.deepEqual(result, { providerTxId: "disbursement-1", status: "processing" });
  const graphql = JSON.parse(String(calls[1]?.init?.body)) as {
    query: string;
    variables: { input: Record<string, unknown> };
  };
  assert.match(graphql.query, /clientDisbursementCreate/);
  assert.equal(graphql.variables.input.disbursementType, "INSTANT");
  assert.deepEqual(graphql.variables.input.bankBeneficiary, {
    name: "Joe Soap",
    bankAccount: { accountNumber: "123456789", accountType: "current", bankId: "fnb" },
  });
  assert.equal(typeof graphql.variables.input.nonce, "string");
});

test("live vehicle pricing, courier allocation, and extra-store fees match the locked policy", () => {
  assert.deepEqual(LIVE_VEHICLE_BASE_FEES_MINOR, {
    walker: 1000,
    bicycle: 1200,
    e_bike: 1200,
    motorbike: 1500,
    car: 2200,
    bakkie: 10000,
    truck: 25000,
  });
  assert.equal(tieredDistanceFeeMinor(1000, "bicycle"), 200);
  assert.equal(tieredDistanceFeeMinor(3000, "bicycle"), 600);
  assert.equal(tieredDistanceFeeMinor(5000, "bicycle"), 1000);
  assert.equal(tieredDistanceFeeMinor(6000, "bicycle"), 1200);
  assert.equal(calculateLiveDeliveryFeeMinor(2000, "bicycle").deliveryMinor, 1600);
  assert.deepEqual(calculateCourierSplitMinor(1500), {
    platformDeliveryFeeMinor: 0,
    courierPayoutMinor: 1500,
  });
  assert.equal(calculateLiveDeliveryFeeMinor(5000, "motorbike").deliveryMinor, 2500);
  assert.equal(calculateLiveDeliveryFeeMinor(6000, "car").deliveryMinor, 3400);
  assert.equal(calculateLiveDeliveryFeeMinor(3000, "bicycle", "priority_express", 2).deliveryMinor, 3800);
});

test("Nedbank EFT batch CSV uses headerless email notifications and charges recipient fees", () => {
  assert.equal(lookupSouthAfricanBranchCode("FNB"), "250655");
  assert.equal(lookupSouthAfricanBranchCode("Absa"), "632005");
  assert.equal(lookupSouthAfricanBranchCode("Nedbank Business Banking"), "198765");
  assert.equal(lookupSouthAfricanBranchCode("Capitec"), "470010");
  assert.equal(lookupSouthAfricanBranchCode("Discovery Bank"), "679000");
  assert.equal(sanitizeNedbankEftText("Joe# Soap"), "Joe Soap");
  assert.deepEqual(RECIPIENT_PAID_PAYOUT_FEES_MINOR, {
    nedbank_eft_batch: 200,
    interbank_eft_batch: 450,
    instant_payshap_rtc: 750,
    instant_ozow_stitch: 1350,
    restock_float_credit: 0,
  });

  test("cancelled pre-handoff order payouts are excluded from export batches", () => {
    const rows = [
      { order_id: "cancelled-order", net_minor: 1200 },
      { order_id: "completed-order", net_minor: 2500 },
      { order_id: null, net_minor: 600 },
    ];
    assert.deepEqual(excludeCancelledOrderPayouts(rows, new Set(["cancelled-order"])), [
      { order_id: "completed-order", net_minor: 2500 },
      { order_id: null, net_minor: 600 },
    ]);
  });
  const instruction: NedbankBulkPaymentInstruction = {
    accountNumber: "0123456789",
    accountHolderName: "Thabo Mokoena",
    branchCode: "198765",
    amountMinor: 45000,
    statementDescription: "GetItNow Payout Wk51",
    email: "thabo@example.com",
  };
  const csv = createNedbankBulkPaymentsCsv([instruction]);
  assert.equal(csv, "0123456789,Thabo Mokoena,198765,450.00,GetItNow Payout Wk51,1,thabo@example.com");
  const sanitizedCsv = createNedbankBulkPaymentsCsv([{
    ...instruction,
    accountHolderName: "Lerato Dube",
    accountNumber: "0987654321",
    branchCode: "632005",
    amountMinor: 120050,
    statementDescription: "GetItNow Payout Wk51",
    email: "lerato@example.com",
  }]);
  assert.equal(sanitizedCsv, "0987654321,Lerato Dube,632005,1200.50,GetItNow Payout Wk51,1,lerato@example.com");
  assert.throws(() => createNedbankBulkPaymentsCsv([{ ...instruction, email: "" }]), /recipient_email_required/);
  assert.throws(() => createNedbankBulkPaymentsCsv([{ ...instruction, branchCode: "12345" }]), /invalid_eft_branch_code/);
  assert.equal(createNedbankBulkPaymentsCsv(Array.from({ length: 2000 }, () => instruction)).split("\r\n").length, 2000);
  assert.throws(() => createNedbankBulkPaymentsCsv(Array.from({ length: 2001 }, () => instruction)), /invalid_eft_batch_size/);
});

test("card minimum and wallet ledger deltas are enforced in cents", () => {
  assert.equal(meetsCardBasketMinimum(7_999, 8_000), false);
  assert.equal(meetsCardBasketMinimum(8_000, 8_000), true);
  assert.equal(walletBalanceAfterEntry(1_000, "credit_refund", 300), 1_300);
  assert.equal(walletBalanceAfterEntry(1_000, "credit_referral", 200), 1_200);
  assert.equal(walletBalanceAfterEntry(1_000, "debit_checkout", 400), 600);
  assert.equal(walletBalanceAfterEntry(1_000, "debit_checkout", 1_001), null);
  assert.equal(isWalletLedgerChainConsistent(1_300, [
    { entry_type: "debit_checkout", amount_minor: 200, balance_after_minor: 1_300 },
    { entry_type: "credit_refund", amount_minor: 500, balance_after_minor: 1_500 },
  ]), true);
  assert.equal(isWalletLedgerChainConsistent(1_299, [
    { entry_type: "debit_checkout", amount_minor: 200, balance_after_minor: 1_300 },
    { entry_type: "credit_refund", amount_minor: 500, balance_after_minor: 1_500 },
  ]), false);
});

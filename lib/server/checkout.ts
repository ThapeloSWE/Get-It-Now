import { z } from "zod";
import type { Logger } from "./log.ts";
import { RoutingError } from "./mapbox.ts";
import type { Coordinate, RoadRoute } from "./mapbox.ts";
import { PaymentSessionError, type PaymentGatewayAdapter } from "./payments.ts";
import {
  BNPL_MINIMUM_MINOR,
  MAX_TIP_MINOR,
} from "../constants.ts";
import type { PayoutPlan } from "../pricing.ts";
import {
  calculateBuyerServiceFeeMinor,
  calculateVendorPayoutMinor as calculateShelfPayoutMinor,
} from "../pricing.ts";
export { calculateDeliveryFeeMinor } from "../pricing.ts";

const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const MAX_BODY_BYTES = 16 * 1024;

const checkoutBodyObjectSchema = z.object({
    items: z
      .array(
        z
          .object({
            catalog_item_id: z.string().regex(UUID),
            quantity: z.number().int().min(1).max(99),
            note: z.string().max(500).optional(),
            substitution_rule: z.enum(["contact_first", "closest_match", "auto_refund"]).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(50),
    dropoff: z
      .object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) })
      .strict(),
    tip_minor: z.number().int().min(0).max(MAX_TIP_MINOR).default(0),
    provider: z.enum(["ikhokha", "ozow", "stitch", "wallet"]),
    rail: z.enum(["instant_eft", "payshap", "capitec_pay", "card", "wallet", "bnpl", "apple_pay", "google_pay"]).default("instant_eft"),
    vehicle_class: z.enum(["walker", "bicycle", "e_bike", "motorbike", "car", "bakkie", "truck"]).default("bicycle"),
    courier_option: z.enum(["standard_batch", "priority_express", "heavy_bulk", "hub_retainer", "p2p_errand", "heading_home"]).default("standard_batch"),
    extra_stops: z.number().int().min(0).max(49).default(0),
    reverse_trip: z.boolean().default(false),
    collection_count: z.number().int().min(0).max(999).default(0),
    collection_notes: z.string().max(1000).default(""),
    age_verified: z.boolean().default(false),
    wallet_applied_minor: z.number().int().min(0).max(10_000_000).default(0),
    preferences: z.object({
      fulfillment_mode: z.enum(["delivery", "collection"]).default("delivery"),
      scheduled_window: z.string().max(80).optional(),
      handover_preference: z.enum(["direct", "gate", "security"]).default("direct"),
      cutlery_opt_in: z.boolean().default(false),
      dropoff_address: z.string().trim().max(500).default(""),
      dropoff_landmark: z.string().trim().max(1000).default(""),
      is_gift_order: z.boolean().default(false),
      recipient_name: z.string().trim().min(1).max(120).optional(),
      recipient_phone: z.string().trim().regex(/^[+()\d\s-]+$/).max(25).optional(),
    }).strict().superRefine((preferences, context) => {
      if (preferences.is_gift_order) {
        if (!preferences.recipient_name) {
          context.addIssue({ code: "custom", path: ["recipient_name"], message: "Recipient name is required for gift orders." });
        }
        const digitCount = preferences.recipient_phone?.replace(/\D/g, "").length ?? 0;
        if (!preferences.recipient_phone || digitCount < 9 || digitCount > 15) {
          context.addIssue({ code: "custom", path: ["recipient_phone"], message: "A valid recipient phone number is required for gift orders." });
        }
      } else if (preferences.recipient_name !== undefined || preferences.recipient_phone !== undefined) {
        context.addIssue({ code: "custom", path: ["recipient_name"], message: "Recipient details are only valid for gift orders." });
      }
    }).default({
      fulfillment_mode: "delivery",
      handover_preference: "direct",
      cutlery_opt_in: false,
      dropoff_address: "",
      dropoff_landmark: "",
      is_gift_order: false,
    }),
    coupon_code: z.string().trim().min(1).max(80).optional(),
    client_request_id: z.string().min(8).max(100).regex(/^[A-Za-z0-9._:-]+$/),
  }).strict();

function isProviderRail(
  provider: "ikhokha" | "ozow" | "stitch" | "wallet",
  rail: "instant_eft" | "payshap" | "capitec_pay" | "card" | "wallet" | "bnpl" | "apple_pay" | "google_pay",
): boolean {
  if (provider === "wallet") return rail === "wallet";
  if (provider === "ikhokha") return ["instant_eft","card","apple_pay","google_pay","bnpl"].includes(rail);
  return provider === "ozow" ? rail !== "card" : rail === "card" || rail === "bnpl";
}

export const checkoutBodySchema = checkoutBodyObjectSchema.superRefine((value, context) => {
  if (!isProviderRail(value.provider, value.rail)) {
    context.addIssue({ code: "custom", path: ["rail"], message: "The selected payment rail does not match the provider." });
  }
  if (value.reverse_trip && (value.collection_count < 1 || !value.collection_notes.trim())) {
    context.addIssue({ code: "custom", path: ["collection_notes"], message: "Returnable collection details are required." });
  }
});

export type CheckoutBody = z.infer<typeof checkoutBodySchema>;

export const quoteBodySchema = z
  .object({
    items: checkoutBodyObjectSchema.shape.items,
    dropoff: checkoutBodyObjectSchema.shape.dropoff,
    tip_minor: checkoutBodyObjectSchema.shape.tip_minor,
    provider: checkoutBodyObjectSchema.shape.provider.default("ozow"),
    rail: checkoutBodyObjectSchema.shape.rail.default("instant_eft"),
    vehicle_class: checkoutBodyObjectSchema.shape.vehicle_class,
    courier_option: checkoutBodyObjectSchema.shape.courier_option,
    extra_stops: checkoutBodyObjectSchema.shape.extra_stops,
    reverse_trip: checkoutBodyObjectSchema.shape.reverse_trip,
  })
  .strict()
  .superRefine((value, context) => {
    if (!isProviderRail(value.provider, value.rail)) {
      context.addIssue({ code: "custom", path: ["rail"], message: "The selected payment rail does not match the provider." });
    }
  });

export type QuoteBody = z.infer<typeof quoteBodySchema>;

export interface AuthenticatedUser {
  id: string;
}

export interface CreateOrderInput {
  customerId: string;
  items: CheckoutBody["items"];
  dropoff: Coordinate;
  routeDistanceM: number;
  routeSource: string;
  provider: "ikhokha" | "ozow" | "stitch" | "wallet";
  clientRequestId: string;
  tipMinor: number;
  vehicleClass: "walker" | "bicycle" | "e_bike" | "motorbike" | "car" | "bakkie" | "truck";
  courierOption: "standard_batch" | "priority_express" | "heavy_bulk" | "hub_retainer" | "p2p_errand" | "heading_home";
  extraStops: number;
  reverseTrip: boolean;
  collectionCount: number;
  collectionNotes: string;
  ageVerified: boolean;
}

export function calculateVendorPayoutMinor(subtotalMinor: number, plan: PayoutPlan): {
  shelfMarkupMinor: number;
  vendorPayoutMinor: number;
} {
  if (!Number.isSafeInteger(subtotalMinor) || subtotalMinor < 0
    || (plan !== "weekly" && plan !== "48h")) {
    throw new Error("invalid_vendor_payout");
  }
  const { shelfMarkupMinor, vendorPayoutMinor } = calculateShelfPayoutMinor(subtotalMinor, plan);
  return { shelfMarkupMinor, vendorPayoutMinor };
}

export function calculateBnplAvailable(totalMinor: number): boolean {
  return Number.isSafeInteger(totalMinor) && totalMinor >= BNPL_MINIMUM_MINOR;
}

export function calculateCustomerServiceFeeMinor(itemsSubtotalMinor: number, plan: PayoutPlan = "weekly"): number {
  if (!Number.isSafeInteger(itemsSubtotalMinor) || itemsSubtotalMinor < 0) {
    throw new Error("invalid_items_subtotal");
  }
  return calculateBuyerServiceFeeMinor(itemsSubtotalMinor, plan);
}

export type RpcResult<T> = { data: T; error: null } | { data: null; error: { message: string } };

export interface CheckoutDeps {
  log: Logger;
  newRequestId: () => string;
  authenticate: (token: string) => Promise<AuthenticatedUser | null>;
  listPickupPoints: (items: CheckoutBody["items"]) => Promise<RpcResult<Array<{ vendorId: string } & Coordinate>>>;
  resolveRoute: (pickups: Coordinate[], dropoff: Coordinate) => Promise<RoadRoute>;
  createOrder: (input: CreateOrderInput) => Promise<RpcResult<Record<string, unknown>>>;
  quoteCart: (
    items: QuoteBody["items"],
    routeDistanceM: number,
    tipMinor: number,
    vehicleClass?: QuoteBody["vehicle_class"],
    courierOption?: QuoteBody["courier_option"],
    extraStops?: number,
    reverseTrip?: boolean,
  ) => Promise<RpcResult<Record<string, unknown>>>;
  paymentGateway: PaymentGatewayAdapter;
  savePaymentSession?: (userId: string, reference: string, redirectUrl: string, rail: CheckoutBody["rail"]) => Promise<RpcResult<null>>;
  applyWalletDebit?: (userId: string, amountMinor: number, reference: string) => Promise<RpcResult<Record<string, unknown>>>;
  applyGatewayFee?: (
    orderId: string,
    userId: string,
    provider: CheckoutBody["provider"],
    rail: CheckoutBody["rail"],
  ) => Promise<RpcResult<{ gateway_fee_minor: number; total_minor: number }>>;
  getCheckoutRules?: () => Promise<RpcResult<{ card_min_basket_minor: number }>>;
  reserveCoupon?: (
    customerId: string,
    orderId: string,
    couponCode: string,
    idempotencyKey: string,
    itemsSubtotalMinor: number,
    deliveryMinor: number,
    rail: CheckoutBody["rail"],
    vehicleClass: CheckoutBody["vehicle_class"],
  ) => Promise<RpcResult<Record<string, unknown>>>;
  confirmWalletPayment?: (reference: string) => Promise<RpcResult<Record<string, unknown>>>;
  getOrderTotal?: (orderId: string, userId: string) => Promise<RpcResult<{ totalMinor: number }>>;
  getPaymentSession?: (userId: string, reference: string) => Promise<RpcResult<{
    redirectUrl: string | null;
    status: string;
    walletAppliedMinor: number;
  }>>;
  recordCheckoutPreferences?: (
    orderId: string,
    userId: string,
    items: CheckoutBody["items"],
    preferences: CheckoutBody["preferences"],
  ) => Promise<RpcResult<Record<string, unknown>>>;
}

interface ErrorMapping {
  status: number;
  code: string;
}

const DB_ERRORS: Record<string, ErrorMapping> = {
  cart_empty: { status: 400, code: "cart_empty" },
  cart_too_large: { status: 400, code: "cart_too_large" },
  minimum_item_subtotal_not_met: { status: 400, code: "minimum_item_subtotal_not_met" },
  card_minimum_not_met: { status: 400, code: "card_minimum_not_met" },
  bnpl_minimum_checkout_100_zar: { status: 400, code: "bnpl_minimum_checkout_100_zar" },
  cart_multi_vendor_not_allowed: { status: 409, code: "cart_multi_vendor_not_allowed" },
  invalid_cart_item: { status: 422, code: "invalid_cart_item" },
  invalid_tip: { status: 400, code: "invalid_tip" },
  invalid_dropoff: { status: 400, code: "invalid_dropoff" },
  item_unavailable: { status: 409, code: "item_unavailable" },
  vendor_not_routable: { status: 422, code: "vendor_not_routable" },
  customer_not_found: { status: 403, code: "customer_not_found" },
  wallet_insufficient_funds: { status: 409, code: "wallet_insufficient_funds" },
  wallet_amount_exceeds_total: { status: 400, code: "wallet_amount_exceeds_total" },
  wallet_profile_not_found: { status: 404, code: "wallet_unavailable" },
  payment_transaction_not_found: { status: 404, code: "payment_transaction_not_found" },
  payment_amount_not_found: { status: 500, code: "internal_error" },
  payment_attempt_not_found: { status: 500, code: "internal_error" },
  payment_transaction_not_payable: { status: 409, code: "payment_not_payable" },
  wallet_debit_idempotency_conflict: { status: 409, code: "checkout_replay_conflict" },
  invalid_checkout_preferences: { status: 400, code: "invalid_checkout_preferences" },
  age_verification_required: { status: 400, code: "age_verification_required" },
  reverse_trip_collection_required: { status: 400, code: "reverse_trip_collection_required" },
  reverse_trip_requires_returnable_items: { status: 400, code: "reverse_trip_requires_returnable_items" },
  invalid_collection_details: { status: 400, code: "invalid_collection_details" },
  checkout_fee_conflict: { status: 409, code: "checkout_replay_conflict" },
  checkout_item_not_found: { status: 409, code: "checkout_item_not_found" },
  order_not_payable: { status: 409, code: "order_not_payable" },
  coupon_not_found_or_inactive: { status: 404, code: "coupon_not_found_or_inactive" },
  coupon_expired: { status: 409, code: "coupon_expired" },
  coupon_not_started: { status: 409, code: "coupon_not_started" },
  coupon_minimum_not_met: { status: 400, code: "coupon_minimum_not_met" },
  coupon_budget_exceeded: { status: 409, code: "coupon_budget_exceeded" },
  coupon_lifetime_limit: { status: 409, code: "coupon_lifetime_limit" },
  coupon_daily_limit: { status: 409, code: "coupon_daily_limit" },
  coupon_rolling_limit: { status: 409, code: "coupon_rolling_limit" },
  coupon_weekly_limit: { status: 409, code: "coupon_weekly_limit" },
  coupon_monthly_limit: { status: 409, code: "coupon_monthly_limit" },
  coupon_cooldown_active: { status: 409, code: "coupon_cooldown_active" },
  global_promo_freeze: { status: 503, code: "coupon_promotions_frozen" },
};

function mapDbError(message: string): ErrorMapping {
  for (const [key, mapping] of Object.entries(DB_ERRORS)) {
    if (message.includes(key)) return mapping;
  }
  return { status: 500, code: "internal_error" };
}

export function calculateGatewayProcessingFeeMinor(
  amountMinor: number,
  _provider: "ikhokha" | "ozow" | "stitch" | "wallet",
  _rail: "instant_eft" | "payshap" | "capitec_pay" | "card" | "wallet" | "bnpl" | "apple_pay" | "google_pay",
): number {
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) throw new Error("invalid_checkout_total");
  return 0;
}

export function meetsCardBasketMinimum(itemsSubtotalMinor: number, cardMinimumMinor: number): boolean {
  return Number.isSafeInteger(itemsSubtotalMinor) && itemsSubtotalMinor >= 0
    && Number.isSafeInteger(cardMinimumMinor) && cardMinimumMinor >= 0
    && itemsSubtotalMinor >= cardMinimumMinor;
}

function quoteWithGatewayFee(quote: Record<string, unknown>, feeMinor: number): Record<string, unknown> {
  const totalMinor = Number(quote.total_minor);
  if (!Number.isSafeInteger(totalMinor) || totalMinor < 0) throw new Error("invalid_checkout_quote");
  return {
    ...quote,
    gateway_processing_fee_minor: feeMinor,
    gateway_processing_fee_rate_bps: feeMinor > 0 ? 150 : 0,
    gateway_processing_fee_min_minor: feeMinor > 0 ? 100 : 0,
    total_minor: totalMinor + feeMinor,
  };
}

export async function handleQuote(req: Request, deps: CheckoutDeps): Promise<Response> {
  const requestId = deps.newRequestId();
  const log = deps.log.child({ request_id: requestId });
  const respond = (status: number, body: Record<string, unknown>, headers: Record<string, string> = {}): Response =>
    new Response(JSON.stringify({ ...body, request_id: requestId }), {
      status,
      headers: { "content-type": "application/json", "cache-control": "no-store", "x-request-id": requestId, ...headers },
    });
  const fail = (status: number, code: string, headers?: Record<string, string>): Response =>
    respond(status, { error: code }, headers);

  try {
    const authorization = req.headers.get("authorization") ?? "";
    const match = /^Bearer\s+(\S+)$/i.exec(authorization);
    if (!match?.[1]) return fail(401, "unauthorized");
    const user = await deps.authenticate(match[1]);
    if (!user) {
      log.warn("quote.unauthorized");
      return fail(401, "unauthorized");
    }

    const raw = await req.text();
    if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) return fail(413, "payload_too_large");
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return fail(400, "invalid_json");
    }
    const parsed = quoteBodySchema.safeParse(json);
    if (!parsed.success) {
      log.warn("quote.invalid_body", { user_id: user.id, issues: parsed.error.issues.map((i) => i.path.join(".")) });
      return respond(400, { error: "invalid_body", fields: parsed.error.issues.map((i) => i.path.join(".")) });
    }

    const pickupResult = await deps.listPickupPoints(parsed.data.items);
    if (pickupResult.error) {
      log.error("quote.pickup_lookup_failed", { user_id: user.id, message: pickupResult.error.message });
      return fail(500, "internal_error");
    }
    if (pickupResult.data.length === 0) return fail(409, "item_unavailable");

    let route: RoadRoute;
    try {
      route = await deps.resolveRoute(pickupResult.data, parsed.data.dropoff);
    } catch (error) {
      if (!(error instanceof RoutingError)) throw error;
      log.error("quote.routing_failed", {
        user_id: user.id,
        code: error.code,
        upstream_status: error.upstreamStatus,
      });
      if (error.code === "no_route") return fail(422, "unroutable_location");
      if (error.code === "out_of_range") return fail(422, "out_of_service_area");
      if (error.code === "too_many_pickups") return fail(422, "too_many_pickups");
      return fail(503, "routing_unavailable", { "retry-after": "5" });
    }

    const quoted = await deps.quoteCart(
      parsed.data.items,
      route.distanceM,
      parsed.data.tip_minor,
      parsed.data.vehicle_class,
      parsed.data.courier_option,
      parsed.data.extra_stops,
      parsed.data.reverse_trip,
    );
    if (quoted.error) {
      const mapped = mapDbError(quoted.error.message);
      log[mapped.status >= 500 ? "error" : "warn"]("quote.pricing_rejected", {
        user_id: user.id,
        code: mapped.code,
        message: quoted.error.message,
      });
      return fail(mapped.status, mapped.code);
    }

    let decoratedQuote: Record<string, unknown>;
    try {
      const feeMinor = calculateGatewayProcessingFeeMinor(
        Number(quoted.data.total_minor),
        parsed.data.provider,
        parsed.data.rail,
      );
      decoratedQuote = quoteWithGatewayFee(quoted.data, feeMinor);
    } catch (error) {
      log.error("quote.invalid_total", { error });
      return fail(503, "service_unavailable");
    }

    return respond(200, {
      quote: decoratedQuote,
      route_source: route.source,
      expires_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
    });
  } catch (error) {
    log.error("quote.unhandled", { error });
    return fail(500, "internal_error");
  }
}

export async function handleCheckout(req: Request, deps: CheckoutDeps): Promise<Response> {
  const requestId = deps.newRequestId();
  const log = deps.log.child({ request_id: requestId });
  const startedAt = Date.now();

  const respond = (status: number, body: Record<string, unknown>, headers: Record<string, string> = {}): Response =>
    new Response(JSON.stringify({ ...body, request_id: requestId }), {
      status,
      headers: { "content-type": "application/json", "cache-control": "no-store", "x-request-id": requestId, ...headers },
    });
  const fail = (status: number, code: string, headers?: Record<string, string>): Response =>
    respond(status, { error: code }, headers);

  try {
    const authorization = req.headers.get("authorization") ?? "";
    const match = /^Bearer\s+(\S+)$/i.exec(authorization);
    if (!match?.[1]) return fail(401, "unauthorized");
    const user = await deps.authenticate(match[1]);
    if (!user) {
      log.warn("checkout.unauthorized");
      return fail(401, "unauthorized");
    }
    const userLog = log.child({ user_id: user.id });

    const raw = await req.text();
    if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) return fail(413, "payload_too_large");
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return fail(400, "invalid_json");
    }
    const parsed = checkoutBodySchema.safeParse(json);
    if (!parsed.success) {
      userLog.warn("checkout.invalid_body", { issues: parsed.error.issues.map((i) => i.path.join(".")) });
      return respond(400, { error: "invalid_body", fields: parsed.error.issues.map((i) => i.path.join(".")) });
    }
    const body = parsed.data;

    const pickupResult = await deps.listPickupPoints(body.items);
    if (pickupResult.error) {
      userLog.error("checkout.pickup_lookup_failed", { message: pickupResult.error.message });
      return fail(500, "internal_error");
    }
    if (pickupResult.data.length === 0) return fail(409, "item_unavailable");

    let route: RoadRoute;
    try {
      route = await deps.resolveRoute(pickupResult.data, body.dropoff);
    } catch (error) {
      if (error instanceof RoutingError) {
        userLog.error("checkout.routing_failed", {
          code: error.code,
          upstream_status: error.upstreamStatus,
          duration_ms: Date.now() - startedAt,
        });
        if (error.code === "no_route") return fail(422, "unroutable_location");
        if (error.code === "out_of_range") return fail(422, "out_of_service_area");
        if (error.code === "too_many_pickups") return fail(422, "too_many_pickups");
        return fail(503, "routing_unavailable", { "retry-after": "5" });
      }
      throw error;
    }

    const quote = await deps.quoteCart(
      body.items,
      route.distanceM,
      body.tip_minor,
      body.vehicle_class,
      body.courier_option,
      body.extra_stops,
      body.reverse_trip,
    );
    if (quote.error) {
      const mapped = mapDbError(quote.error.message);
      return fail(mapped.status, mapped.code);
    }
    const itemsSubtotalMinor = Number(quote.data.items_total_minor);
    const authoritativeTotalMinor = Number(quote.data.total_minor);
    if (!Number.isSafeInteger(itemsSubtotalMinor) || itemsSubtotalMinor < 100) {
      return fail(400, "minimum_item_subtotal_not_met");
    }
    if (!Number.isSafeInteger(authoritativeTotalMinor) || authoritativeTotalMinor < 0) {
      userLog.error("checkout.quote_total_invalid");
      return fail(503, "service_unavailable");
    }
    if (body.provider === "stitch" && body.rail === "card" && itemsSubtotalMinor < 8000) {
      return fail(400, "card_minimum_not_met");
    }
    if (body.rail === "bnpl" && authoritativeTotalMinor < 10000) {
      return fail(400, "bnpl_minimum_checkout_100_zar");
    }
    if (body.rail === "bnpl" && process.env.ENABLE_BNPL_RAIL?.trim().toLowerCase() !== "true") {
      return fail(400, "bnpl_minimum_checkout_100_zar");
    }

    const created = await deps.createOrder({
      customerId: user.id,
      items: body.items,
      dropoff: body.dropoff,
      routeDistanceM: route.distanceM,
      routeSource: route.source,
      provider: body.provider,
      clientRequestId: body.client_request_id,
      tipMinor: body.tip_minor,
      vehicleClass: body.vehicle_class,
      courierOption: body.courier_option,
      extraStops: body.extra_stops,
      reverseTrip: body.reverse_trip,
      collectionCount: body.collection_count,
      collectionNotes: body.collection_notes,
      ageVerified: body.age_verified,
    });
    if (created.error) {
      const mapped = mapDbError(created.error.message);
      userLog[mapped.status >= 500 ? "error" : "warn"]("checkout.order_rejected", {
        code: mapped.code,
        message: created.error.message,
      });
      return fail(mapped.status, mapped.code);
    }

    const result = created.data;
    let couponDiscountMinor = 0;
    let couponReservationId: string | null = null;
    if (body.coupon_code) {
      if (!deps.reserveCoupon) return fail(503, "service_unavailable");
      const deliveryMinor = Number(quote.data.delivery_fee_minor ?? 0);
      if (!Number.isSafeInteger(deliveryMinor) || deliveryMinor < 0) {
        return fail(503, "service_unavailable");
      }
      const reserved = await deps.reserveCoupon(
        user.id,
        String(result.order_id),
        body.coupon_code,
        body.client_request_id,
        itemsSubtotalMinor,
        deliveryMinor,
        body.rail,
        body.vehicle_class,
      );
      if (reserved.error) {
        const mapped = mapDbError(reserved.error.message);
        userLog[mapped.status >= 500 ? "error" : "warn"]("checkout.coupon_rejected", {
          order_id: result.order_id,
          code: mapped.code,
        });
        return fail(mapped.status, mapped.code);
      }
      couponDiscountMinor = Number(reserved.data.discount_minor ?? reserved.data.held_discount_minor ?? 0);
      couponReservationId = typeof reserved.data.reservation_id === "string" ? reserved.data.reservation_id : null;
      if (!Number.isSafeInteger(couponDiscountMinor) || couponDiscountMinor < 0) {
        return fail(503, "service_unavailable");
      }
    }
    const replayed = result.replayed === true;
    if (typeof result.order_id !== "string" || !deps.applyGatewayFee) {
      userLog.error("checkout.gateway_fee_rules_unavailable", { order_id: result.order_id });
      return fail(503, "service_unavailable");
    }
    const feeResult = await deps.applyGatewayFee(result.order_id, user.id, body.provider, body.rail);
    if (feeResult.error) {
      const mapped = mapDbError(feeResult.error.message);
      userLog[mapped.status >= 500 ? "error" : "warn"]("checkout.gateway_fee_rejected", {
        order_id: result.order_id,
        code: mapped.code,
        message: feeResult.error.message,
      });
      return fail(mapped.status, mapped.code);
    }
    const gatewayFeeMinor = Number(feeResult.data.gateway_fee_minor);
    const feeAuthoritativeTotalMinor = Number(feeResult.data.total_minor);
    if (!Number.isSafeInteger(gatewayFeeMinor) || gatewayFeeMinor < 0
      || !Number.isSafeInteger(feeAuthoritativeTotalMinor) || feeAuthoritativeTotalMinor < 0) {
      userLog.error("checkout.gateway_fee_invalid", { order_id: result.order_id });
      return fail(503, "service_unavailable");
    }
    if (typeof result.order_id === "string" && deps.recordCheckoutPreferences) {
      const saved = await deps.recordCheckoutPreferences(
        result.order_id,
        user.id,
        body.items,
        body.preferences,
      );
      if (saved.error) {
        const mapped = mapDbError(saved.error.message);
        userLog[mapped.status >= 500 ? "error" : "warn"]("checkout.preferences_rejected", {
          order_id: result.order_id,
          code: mapped.code,
        });
        return fail(mapped.status, mapped.code);
      }
    }
    const baseUrl = new URL(req.url);
    let paymentUrl: string | null = null;
    let grossAmountMinor = feeAuthoritativeTotalMinor;
    let amountMinor = grossAmountMinor;
    let paymentStatus = String(result.payment_status ?? "pending");
    const reference = String(result.payment_reference ?? "");

    if (replayed && deps.getOrderTotal && typeof result.order_id === "string") {
      const total = await deps.getOrderTotal(result.order_id, user.id);
      if (total.error) return fail(503, "service_unavailable");
      grossAmountMinor = total.data.totalMinor;
      amountMinor = grossAmountMinor;
    }

    if (!Number.isSafeInteger(grossAmountMinor) || grossAmountMinor < 0
      || body.wallet_applied_minor > grossAmountMinor) {
      userLog.warn("checkout.invalid_wallet_split", { order_id: result.order_id });
      return fail(400, "wallet_amount_exceeds_total");
    }
    amountMinor = grossAmountMinor - body.wallet_applied_minor;

    let sessionReused = false;
    if (replayed && deps.getPaymentSession) {
      const prior = await deps.getPaymentSession(user.id, reference);
      if (prior.error) return fail(503, "service_unavailable");
      if (prior.data.walletAppliedMinor !== body.wallet_applied_minor) {
        return fail(409, "checkout_replay_conflict");
      }
      if (prior.data.status === "paid_escrow" || prior.data.status === "released") {
        return respond(200, {
          order_id: result.order_id,
          payment_reference: reference,
          provider: body.provider,
          amount_minor: prior.data.status === "paid_escrow" ? amountMinor : 0,
          wallet_applied_minor: body.wallet_applied_minor,
          payment_status: prior.data.status,
          currency: result.currency ?? "ZAR",
          payment_url: null,
          replayed: true,
          gateway_processing_fee_minor: gatewayFeeMinor,
          coupon_code: body.coupon_code ?? null,
          coupon_discount_minor: couponDiscountMinor,
          coupon_reservation_id: couponReservationId,
          quote: typeof result.quote === "object" && result.quote !== null
            ? quoteWithGatewayFee(result.quote as Record<string, unknown>, gatewayFeeMinor) : null,
        });
      }
      if (prior.data.status === "failed" || prior.data.status === "cancelled" || prior.data.status === "refunded") {
        return fail(409, "payment_not_payable");
      }
      if (prior.data.redirectUrl) {
        paymentUrl = prior.data.redirectUrl;
        sessionReused = true;
      }
    }

    try {
      if (amountMinor > 0 && !sessionReused) {
        const successUrl = new URL("/checkout/return", baseUrl.origin);
        successUrl.searchParams.set("reference", reference);
        const failureUrl = new URL("/checkout/cancel", baseUrl.origin);
        failureUrl.searchParams.set("reference", reference);
        const session = await deps.paymentGateway.createSession({
          provider: body.provider,
          rail: body.rail,
          reference,
          amountMinor,
          currency: String(result.currency ?? "ZAR"),
          successUrl: successUrl.toString(),
          cancelUrl: failureUrl.toString(),
          failureUrl: failureUrl.toString(),
          notifyUrl: new URL(body.provider === "ikhokha" ? "/api/webhooks/ikhokha" : `/api/payments/webhook/${body.provider}`, baseUrl.origin).toString(),
        });
        paymentUrl = session.paymentUrl;
      }
    } catch (error) {
      if (error instanceof PaymentSessionError) {
        return fail(503, error.code);
      }
      throw error;
    }

    if (body.wallet_applied_minor > 0) {
      if (!deps.applyWalletDebit || !deps.confirmWalletPayment) {
        userLog.error("checkout.wallet_not_configured", { order_id: result.order_id });
        return fail(503, "service_unavailable");
      }
      if (paymentUrl && deps.savePaymentSession) {
        const savedSession = await deps.savePaymentSession(user.id, reference, paymentUrl, body.rail);
        if (savedSession.error) {
          userLog.error("checkout.payment_session_save_failed", { order_id: result.order_id });
          return fail(503, "provider_session_failed");
        }
      }
      const debit = await deps.applyWalletDebit(user.id, body.wallet_applied_minor, reference);
      if (debit.error) {
        const mapped = mapDbError(debit.error.message);
        userLog[mapped.status >= 500 ? "error" : "warn"]("checkout.wallet_debit_rejected", {
          order_id: result.order_id,
          code: mapped.code,
        });
        return fail(mapped.status, mapped.code);
      }
      const due = Number(debit.data.amount_due_minor);
      if (!Number.isSafeInteger(due) || due !== amountMinor) {
        userLog.error("checkout.wallet_due_mismatch", { order_id: result.order_id });
        return fail(503, "payment_confirmation_pending");
      }
      if (due === 0) {
        const confirmation = await deps.confirmWalletPayment(reference);
        if (confirmation.error || confirmation.data.ok !== true) {
          userLog.error("checkout.wallet_confirmation_failed", { order_id: result.order_id });
          return fail(503, "payment_confirmation_pending");
        }
        paymentStatus = "paid_escrow";
      }
    } else if (paymentUrl && deps.savePaymentSession && !sessionReused) {
      const savedSession = await deps.savePaymentSession(user.id, reference, paymentUrl, body.rail);
      if (savedSession.error) {
        userLog.error("checkout.payment_session_save_failed", { order_id: result.order_id });
        return fail(503, "provider_session_failed");
      }
    }
    userLog.info("checkout.order_created", {
      order_id: result.order_id,
      replayed,
      distance_m: route.distanceM,
      route_source: route.source,
      vendor_count: pickupResult.data.length,
      item_count: body.items.length,
      duration_ms: Date.now() - startedAt,
    });

    return respond(replayed ? 200 : 201, {
      order_id: result.order_id,
      order_status: result.order_status,
      payment_attempt_id: result.payment_attempt_id,
      payment_reference: result.payment_reference,
      provider: body.provider,
      rail: body.rail,
      amount_minor: amountMinor,
      wallet_applied_minor: body.wallet_applied_minor,
      payment_status: paymentStatus,
      currency: result.currency,
      payment_url: paymentUrl,
      replayed,
      gateway_processing_fee_minor: gatewayFeeMinor,
      quote: typeof result.quote === "object" && result.quote !== null
        ? quoteWithGatewayFee(result.quote as Record<string, unknown>, gatewayFeeMinor) : null,
    });
  } catch (error) {
    log.error("checkout.unhandled", { error });
    return fail(500, "internal_error");
  }
}

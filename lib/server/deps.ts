import { createClient } from "@supabase/supabase-js";
import type { CheckoutDeps } from "./checkout.ts";
import { getServerEnv } from "./env.ts";
import { createLogger } from "./log.ts";
import { getRoadRoute } from "./mapbox.ts";
import { createPaymentGatewayAdapter } from "./payments.ts";

let deps: CheckoutDeps | undefined;

export function getCheckoutDeps(): CheckoutDeps {
  if (deps) return deps;
  const env = getServerEnv();
  const admin = createClient(env.supabaseUrl, env.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  deps = {
    log: createLogger("checkout-api"),
    newRequestId: () => crypto.randomUUID(),
    authenticate: async (token) => {
      const { data, error } = await admin.auth.getUser(token);
      return error || !data.user ? null : { id: data.user.id };
    },
    listPickupPoints: async (items) => {
      const { data, error } = await admin.rpc("checkout_pickup_points", { p_items: items });
      if (error) return { data: null, error: { message: error.message } };
      const rows = (data ?? []) as Array<{ vendor_id: string; latitude: number; longitude: number }>;
      return {
        data: rows.map((r) => ({ vendorId: r.vendor_id, latitude: r.latitude, longitude: r.longitude })),
        error: null,
      };
    },
    resolveRoute: (pickups, dropoff) =>
      getRoadRoute(pickups, dropoff, { accessToken: env.mapboxToken, timeoutMs: env.mapboxTimeoutMs }),
    createOrder: async (input) => {
      const { data, error } = await admin.rpc("create_order_from_cart", {
        p_customer_id: input.customerId,
        p_items: input.items,
        p_dropoff_lat: input.dropoff.latitude,
        p_dropoff_lng: input.dropoff.longitude,
        p_route_distance_m: input.routeDistanceM,
        p_route_source: input.routeSource,
        p_provider: input.provider,
        p_client_request_id: input.clientRequestId,
        p_tip_minor: input.tipMinor,
        p_vehicle_class: input.vehicleClass,
        p_courier_option: input.courierOption,
        p_extra_stops: input.extraStops,
        p_reverse_trip: input.reverseTrip,
        p_collection_count: input.collectionCount,
        p_collection_notes: input.collectionNotes,
        p_age_verified: input.ageVerified,
      });
      if (error) return { data: null, error: { message: error.message } };
      const result = (data ?? {}) as Record<string, unknown>;
      if (typeof result.order_id === "string") {
        const { error: updateError } = await admin.from("orders")
          .update({ gateway_provider: input.provider })
          .eq("id", result.order_id)
          .eq("customer_id", input.customerId);
        if (updateError) return { data: null, error: { message: "order_gateway_provider_update_failed" } };
      }
      return { data: result, error: null };
    },
    quoteCart: async (items, routeDistanceM, tipMinor, vehicleClass, courierOption, extraStops, reverseTrip) => {
      const { data, error } = await admin.rpc("quote_cart", {
        p_items: items,
        p_route_distance_m: routeDistanceM,
        p_tip_minor: tipMinor,
        p_vehicle_class: vehicleClass ?? "bicycle",
        p_courier_option: courierOption ?? "standard_batch",
        p_extra_stops: extraStops ?? 0,
        p_reverse_trip: reverseTrip ?? false,
      });
      if (error) return { data: null, error: { message: error.message } };
      return { data: (data ?? {}) as Record<string, unknown>, error: null };
    },
    savePaymentSession: async (userId, reference, redirectUrl, rail) => {
      const { data, error } = await admin
        .from("payment_transactions")
        .update({ status: "pending_redirect", redirect_url: redirectUrl, rail })
        .eq("user_id", userId)
        .eq("reference", reference)
        .in("status", ["initiated", "pending_redirect"])
        .select("id")
        .maybeSingle();
      if (error) return { data: null, error: { message: error.message } };
      if (!data) return { data: null, error: { message: "payment_transaction_not_found" } };
      return { data: null, error: null };
    },
    applyWalletDebit: async (userId, amountMinor, reference) => {
      const { data, error } = await admin.rpc("apply_wallet_debit", {
        p_user_id: userId,
        p_amount_minor: amountMinor,
        p_reference: reference,
        p_description: "Wallet checkout",
      });
      if (error) return { data: null, error: { message: error.message } };
      return { data: (data ?? {}) as Record<string, unknown>, error: null };
    },
    applyGatewayFee: async (orderId, userId, provider, rail) => {
      const { data, error } = await admin.rpc("apply_checkout_gateway_fee", {
        p_order_id: orderId,
        p_user_id: userId,
        p_provider: provider,
        p_rail: rail,
      });
      if (error) return { data: null, error: { message: error.message } };
      return { data: (data ?? {}) as { gateway_fee_minor: number; total_minor: number }, error: null };
    },
    getCheckoutRules: async () => {
      const { data, error } = await admin
        .from("system_config")
        .select("checkout_fee_rules")
        .eq("id", true)
        .single();
      if (error || !data || typeof data.checkout_fee_rules !== "object" || data.checkout_fee_rules === null) {
        return { data: null, error: { message: error?.message ?? "checkout_rules_unavailable" } };
      }
      const cardMinimum = Number((data.checkout_fee_rules as Record<string, unknown>).card_min_basket_minor);
      if (!Number.isSafeInteger(cardMinimum) || cardMinimum < 0) {
        return { data: null, error: { message: "checkout_rules_invalid" } };
      }
      return { data: { card_min_basket_minor: cardMinimum }, error: null };
    },
    reserveCoupon: async (customerId, orderId, couponCode, idempotencyKey, itemsSubtotalMinor, deliveryMinor, rail, vehicleClass) => {
      const { data, error } = await admin.rpc("reserve_coupon", {
        p_customer_id: customerId,
        p_order_id: orderId,
        p_coupon_code: couponCode,
        p_idempotency_key: idempotencyKey,
        p_items_subtotal_minor: itemsSubtotalMinor,
        p_delivery_minor: deliveryMinor,
        p_rail: rail,
        p_vehicle_class: vehicleClass,
      });
      if (error) return { data: null, error: { message: error.message } };
      return { data: (data ?? {}) as Record<string, unknown>, error: null };
    },
    confirmWalletPayment: async (reference) => {
      const { data, error } = await admin.rpc("confirm_payment_escrow", {
        p_reference: reference,
        p_provider_tx_id: null,
        p_raw_webhook: { amount_minor: 0, currency: "ZAR", source: "wallet" },
      });
      if (error) return { data: null, error: { message: error.message } };
      return { data: (data ?? {}) as Record<string, unknown>, error: null };
    },
    recordCheckoutPreferences: async (orderId, userId, items, preferences) => {
      const { data, error } = await admin.rpc("record_checkout_preferences", {
        p_order_id: orderId,
        p_user_id: userId,
        p_items: items,
        p_preferences: preferences,
      });
      if (error) return { data: null, error: { message: error.message } };
      return { data: (data ?? {}) as Record<string, unknown>, error: null };
    },
    getOrderTotal: async (orderId, userId) => {
      const { data, error } = await admin
        .from("orders")
        .select("order_financials!inner(total_paid_minor)")
        .eq("id", orderId)
        .eq("customer_id", userId)
        .single();
      if (error) return { data: null, error: { message: error.message } };
      const financials = Array.isArray(data.order_financials) ? data.order_financials[0] : data.order_financials;
      if (!financials || !Number.isSafeInteger(financials.total_paid_minor)) {
        return { data: null, error: { message: "order_total_invalid" } };
      }
      return { data: { totalMinor: financials.total_paid_minor }, error: null };
    },
    getPaymentSession: async (userId, reference) => {
      const { data, error } = await admin
        .from("payment_transactions")
        .select("redirect_url,status,wallet_applied_minor")
        .eq("user_id", userId)
        .eq("reference", reference)
        .single();
      if (error) return { data: null, error: { message: error.message } };
      return {
        data: {
          redirectUrl: data.redirect_url,
          status: data.status,
          walletAppliedMinor: data.wallet_applied_minor,
        },
        error: null,
      };
    },
    paymentGateway: createPaymentGatewayAdapter(process.env),
  };
  return deps;
}

import { ConfigError, loadPaymentWebhookConfig, type PaymentWebhookConfig } from "../_shared/config.ts";
import { dispatchOrder } from "../_shared/dispatch.ts";
import { createLogger, serializeError } from "../_shared/log.ts";
import { createAdminClient } from "../_shared/supabase.ts";
import { createPaymentWebhookHandler, type ConfirmPaymentResult } from "./handler.ts";

const log = createLogger("payment-webhook");

// Validated once at cold start: a misconfigured deploy fails loudly instead of at the first payment.
let config: PaymentWebhookConfig;
try {
  config = loadPaymentWebhookConfig((name) => Deno.env.get(name));
} catch (error) {
  log.error("startup.invalid_configuration", {
    problems: error instanceof ConfigError ? error.problems : [serializeError(error).message],
  });
  throw error;
}

const admin = createAdminClient();

const handler = createPaymentWebhookHandler({
  config,
  log,
  nowSeconds: () => Math.floor(Date.now() / 1000),
  newRequestId: () => crypto.randomUUID(),
  async confirmPayment(payment, rawBody) {
    const { data, error } = await admin.rpc("confirm_payment_escrow", {
      p_reference: payment.reference,
      p_provider_tx_id: payment.providerTransactionId ?? null,
      p_raw_webhook: {
        amount_minor: payment.amountMinor,
        currency: payment.currency,
        payload: rawBody,
      },
    });
    if (error) throw new Error(`confirm_payment_escrow failed: ${error.message}`);
    return data as ConfirmPaymentResult;
  },
  async failPayment(payment) {
    const { error: attemptError } = await admin.rpc("fail_payment_attempt", {
      p_provider: payment.provider,
      p_provider_reference: payment.reference,
    });
    if (attemptError) throw new Error(`fail_payment_attempt failed: ${attemptError.message}`);
    const { error: transactionError } = await admin
      .from("payment_transactions")
      .update({ status: "failed" })
      .eq("reference", payment.reference)
      .eq("provider", payment.provider)
      .in("status", ["initiated", "pending_redirect"]);
    if (transactionError) throw new Error(`payment transaction failure update failed: ${transactionError.message}`);
  },
  async dispatch(orderId) {
    await dispatchOrder(admin, orderId);
  },
});

log.info("startup.ready");

// Providers call this endpoint server-to-server, so there is no CORS handling.
// Ozow:   POST /payment-webhook?provider=ozow    (form-encoded notification with Hash)
// Stitch: POST /payment-webhook?provider=stitch  (x-stitch-signature HMAC-SHA256 or Svix-signed JSON)
Deno.serve(handler);

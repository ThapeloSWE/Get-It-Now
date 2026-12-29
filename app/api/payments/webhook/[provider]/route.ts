import { createClient } from "@supabase/supabase-js";
import {
  createPaymentWebhookHandler,
  type ConfirmPaymentResult,
} from "../../../../../supabase/functions/payment-webhook/handler.ts";
import { createLogger } from "../../../../../supabase/functions/_shared/log.ts";
import type { PaymentWebhookConfig } from "../../../../../supabase/functions/_shared/config.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ provider: string }>;
}

function serviceUnavailable(): Response {
  return Response.json(
    { error: "service_unavailable" },
    { status: 503, headers: { "cache-control": "no-store", "retry-after": "5" } },
  );
}

export async function POST(request: Request, { params: routeParams }: RouteContext): Promise<Response> {
  const { provider } = await routeParams;
  if (provider !== "ozow" && provider !== "stitch") {
    return Response.json({ error: "unknown_provider" }, { status: 400, headers: { "cache-control": "no-store" } });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ?? "";
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";
  const siteCode = process.env.OZOW_SITE_CODE?.trim() ?? "";
  const privateKey = process.env.OZOW_PRIVATE_KEY?.trim() ?? "";
  const webhookSecret = process.env.STITCH_WEBHOOK_SECRET?.trim() ?? "";
  if (!supabaseUrl || serviceRoleKey.length < 20
    || (provider === "ozow" && (!siteCode || privateKey.length < 16))
    || (provider === "stitch" && webhookSecret.length < 32)) {
    return serviceUnavailable();
  }

  let validSupabaseUrl: URL;
  try {
    validSupabaseUrl = new URL(supabaseUrl);
  } catch {
    return serviceUnavailable();
  }

  const config: PaymentWebhookConfig = {
    ozow: { siteCode, privateKey },
    stitch: { webhookSecret },
  };
  const admin = createClient(validSupabaseUrl.toString(), serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const handler = createPaymentWebhookHandler({
    config,
    log: createLogger("payment-webhook-api"),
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
      if (!data || typeof data !== "object") throw new Error("confirm_payment_escrow returned invalid data");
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
        .update({
          status: "failed",
          raw_webhook: { provider: payment.provider, reference: payment.reference, status: payment.status },
        })
        .eq("reference", payment.reference)
        .eq("provider", payment.provider)
        .in("status", ["initiated", "pending_redirect"]);
      if (transactionError) throw new Error(`payment transaction failure update failed: ${transactionError.message}`);
    },
    async dispatch(orderId) {
      const { error } = await admin.rpc("dispatch_next_driver", {
        p_order_id: orderId,
        p_offer_window_seconds: 120,
        p_radius_m: 5000,
        p_fallback_radius_m: 10000,
      });
      if (error) throw new Error(`dispatch_next_driver failed: ${error.message}`);
    },
  });

  return handler(request);
}

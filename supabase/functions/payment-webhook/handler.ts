import type { PaymentWebhookConfig } from "../_shared/config.ts";
import { jsonResponse } from "../_shared/http.ts";
import { serializeError, type Logger } from "../_shared/log.ts";
import { parseOzowForm, parseOzowNotification, verifyOzowHash } from "../_shared/payments/ozow.ts";
import {
  parseStitchPaymentEvent,
  verifyStitchHmacSignature,
  verifySvixSignature,
} from "../_shared/payments/stitch.ts";
import type { NormalizedPayment, ParseResult, PaymentProvider } from "../_shared/payments/types.ts";

export const MAX_WEBHOOK_BODY_BYTES = 64 * 1024;

export interface ConfirmPaymentResult {
  ok: boolean;
  code: string;
  order_id?: string;
  dispatch_required?: boolean;
}

export interface PaymentWebhookDeps {
  config: PaymentWebhookConfig;
  log: Logger;
  confirmPayment(payment: NormalizedPayment, rawBody: string): Promise<ConfirmPaymentResult>;
  failPayment(payment: NormalizedPayment): Promise<void>;
  dispatch(orderId: string): Promise<void>;
  nowSeconds(): number;
  newRequestId(): string;
}

// Outcomes already persisted for reconciliation are acknowledged so the provider stops retrying.
const ACKNOWLEDGED_REJECTIONS = new Set(["amount_mismatch", "order_not_payable", "invalid_state"]);

function isProvider(value: string | null): value is PaymentProvider {
  return value === "ozow" || value === "stitch";
}

export function createPaymentWebhookHandler(deps: PaymentWebhookDeps) {
  return async (req: Request): Promise<Response> => {
    const requestId = deps.newRequestId();
    const log = deps.log.child({ request_id: requestId });
    const respond = (body: Record<string, unknown>, status: number): Response => {
      const response = jsonResponse({ ...body, request_id: requestId }, status);
      response.headers.set("x-request-id", requestId);
      return response;
    };

    if (req.method !== "POST") return respond({ error: "method_not_allowed" }, 405);

    const requestUrl = new URL(req.url);
    const pathProvider = requestUrl.pathname.split("/").pop() ?? null;
    const providerParam = requestUrl.searchParams.get("provider") ?? pathProvider;
    if (!isProvider(providerParam)) {
      log.warn("webhook.unknown_provider");
      return respond({ error: "unknown_provider" }, 400);
    }
    const provider = providerParam;
    const plog = log.child({ provider });

    const declaredLength = Number(req.headers.get("content-length") ?? "0");
    if (Number.isFinite(declaredLength) && declaredLength > MAX_WEBHOOK_BODY_BYTES) {
      plog.warn("webhook.payload_too_large");
      return respond({ error: "payload_too_large" }, 413);
    }

    let rawBody: string;
    try {
      rawBody = await req.text();
    } catch (error) {
      plog.warn("webhook.body_unreadable", { error: serializeError(error) });
      return respond({ error: "invalid_body" }, 400);
    }
    if (rawBody.length > MAX_WEBHOOK_BODY_BYTES) {
      plog.warn("webhook.payload_too_large");
      return respond({ error: "payload_too_large" }, 413);
    }

    let parsed: ParseResult;
    try {
      if (provider === "ozow") {
        const fields = parseOzowForm(rawBody);
        if (!fields) {
          plog.warn("webhook.invalid_payload", { code: "duplicate_fields" });
          return respond({ error: "invalid_payload" }, 400);
        }
        if (!(await verifyOzowHash(fields, deps.config.ozow.privateKey))) {
          plog.warn("webhook.invalid_signature");
          return respond({ error: "invalid_signature" }, 403);
        }
        parsed = parseOzowNotification(fields, {
          siteCode: deps.config.ozow.siteCode,
        });
      } else {
        const stitchSignature = req.headers.get("x-stitch-signature");
        const verified = stitchSignature !== null
          ? await verifyStitchHmacSignature({
              secret: deps.config.stitch.webhookSecret,
              signature: stitchSignature,
              rawBody,
            })
          : await verifySvixSignature({
              secret: deps.config.stitch.webhookSecret,
              id: req.headers.get("svix-id"),
              timestamp: req.headers.get("svix-timestamp"),
              signatureHeader: req.headers.get("svix-signature"),
              rawBody,
              nowSeconds: deps.nowSeconds(),
            });
        if (!verified) {
          plog.warn("webhook.invalid_signature");
          return respond({ error: "invalid_signature" }, 403);
        }
        parsed = parseStitchPaymentEvent(rawBody);
      }
    } catch (error) {
      plog.error("webhook.verification_failed", { error: serializeError(error) });
      return respond({ error: "internal_error" }, 500);
    }

    if (!parsed.ok) {
      if (parsed.code === "unsupported_event") {
        plog.info("webhook.ignored", { reason: parsed.code });
        return respond({ ok: true, ignored: true }, 200);
      }
      plog.warn("webhook.rejected", { code: parsed.code });
      return respond({ error: parsed.code }, parsed.code.startsWith("invalid_") ? 400 : 422);
    }

    const payment = parsed.payment;
    const rlog = plog.child({ reference: payment.reference });

    try {
      if (payment.status === "ignored") {
        rlog.info("webhook.ignored", { reason: "non_terminal_status" });
        return respond({ ok: true, ignored: true }, 200);
      }

      if (payment.status === "failed") {
        await deps.failPayment(payment);
        rlog.info("payment.failed");
        return respond({ ok: true }, 200);
      }

      const result = await deps.confirmPayment(payment, rawBody);

      if (result.ok) {
        rlog.info("payment.confirmed", {
          code: result.code,
          order_id: result.order_id,
          amount_minor: payment.amountMinor,
        });

        if (result.dispatch_required && result.order_id) {
          // Payment is already committed; the dispatch sweeper retries if this fails.
          try {
            await deps.dispatch(result.order_id);
          } catch (error) {
            rlog.error("dispatch.after_payment_failed", {
              order_id: result.order_id,
              error: serializeError(error),
            });
          }
        }
        return respond({ ok: true, code: result.code }, 200);
      }

      rlog.error("payment.rejected", {
        code: result.code,
        order_id: result.order_id,
        amount_minor: payment.amountMinor,
        needs_reconciliation: ACKNOWLEDGED_REJECTIONS.has(result.code),
      });
      return respond(
        { ok: false, code: result.code },
        ACKNOWLEDGED_REJECTIONS.has(result.code) ? 200 : 422,
      );
    } catch (error) {
      rlog.error("webhook.processing_failed", { error: serializeError(error) });
      // 5xx makes the provider retry; confirm and fail are idempotent.
      return respond({ error: "internal_error" }, 500);
    }
  };
}

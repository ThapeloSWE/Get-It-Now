import {
  base64ToBytes,
  bytesToBase64,
  bytesToHex,
  constantTimeEqual,
  hmacSha256,
} from "./crypto.ts";
import { parseRandToMinor } from "./money.ts";
import { MAX_REFERENCE_LENGTH, type ParseResult } from "./types.ts";

export const SVIX_TOLERANCE_SECONDS = 300;

export interface StitchHmacVerifyInput {
  secret: string;
  signature: string | null;
  rawBody: string;
}

// Compatibility path for the explicit x-stitch-signature contract: HMAC-SHA256 of the exact
// raw request body, using the configured secret as UTF-8 bytes. Accept hex or base64 digests.
export async function verifyStitchHmacSignature(input: StitchHmacVerifyInput): Promise<boolean> {
  const { secret, signature, rawBody } = input;
  if (secret.length < 32 || !signature) return false;

  const supplied = signature.startsWith("sha256=") ? signature.slice("sha256=".length) : signature;
  const digest = await hmacSha256(new TextEncoder().encode(secret), rawBody);
  const hex = bytesToHex(digest);
  const base64 = bytesToBase64(digest);

  return constantTimeEqual(hex, supplied.toLowerCase()) || constantTimeEqual(base64, supplied);
}

export interface SvixVerifyInput {
  secret: string;
  id: string | null;
  timestamp: string | null;
  signatureHeader: string | null;
  rawBody: string;
  nowSeconds: number;
}

// Stitch delivers webhooks through Svix: HMAC-SHA256 over "<svix-id>.<svix-timestamp>.<raw body>",
// keyed by the base64 bytes after the "whsec_" prefix, sent base64 as space-delimited "v1,<sig>" entries.
export async function verifySvixSignature(input: SvixVerifyInput): Promise<boolean> {
  const { secret, id, timestamp, signatureHeader, rawBody, nowSeconds } = input;
  if (!id || !timestamp || !signatureHeader) return false;
  if (!secret.startsWith("whsec_")) return false;
  if (!/^[0-9]{9,12}$/.test(timestamp)) return false;
  if (Math.abs(nowSeconds - Number(timestamp)) > SVIX_TOLERANCE_SECONDS) return false;

  const keyBytes = base64ToBytes(secret.slice("whsec_".length));
  if (!keyBytes) return false;

  const expected = bytesToBase64(await hmacSha256(keyBytes, `${id}.${timestamp}.${rawBody}`));

  let matched = false;
  for (const entry of signatureHeader.split(" ")) {
    const separator = entry.indexOf(",");
    if (separator < 0 || entry.slice(0, separator) !== "v1") continue;
    // Evaluate every entry so timing does not reveal which one matched.
    if (constantTimeEqual(expected, entry.slice(separator + 1))) matched = true;
  }
  return matched;
}

type JsonObject = Record<string, unknown>;

function asObject(value: unknown): JsonObject | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonObject)
    : null;
}

// Parses the GraphQL-shaped `payment` / `payment.confirmation` webhook. Call only after the
// signature has been verified. Other event shapes are acknowledged and ignored.
export function parseStitchPaymentEvent(rawBody: string): ParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return { ok: false, code: "invalid_json" };
  }

  const client = asObject(asObject(asObject(parsed)?.data)?.client);
  const node = asObject(asObject(client?.paymentInitiationRequests)?.node);
  if (!node) return { ok: false, code: "unsupported_event" };

  const reference = node.externalReference;
  if (typeof reference !== "string" || reference.length === 0 || reference.length > MAX_REFERENCE_LENGTH) {
    return { ok: false, code: "invalid_reference" };
  }

  const state = asObject(node.state);
  const stateType = typeof state?.__typename === "string" ? state.__typename : "";

  if (stateType === "PaymentInitiationRequestCancelled" || stateType === "PaymentInitiationRequestExpired") {
    return {
      ok: true,
      payment: { provider: "stitch", reference, status: "failed", amountMinor: null, currency: null },
    };
  }

  if (stateType !== "PaymentInitiationRequestCompleted") {
    return {
      ok: true,
      payment: { provider: "stitch", reference, status: "ignored", amountMinor: null, currency: null },
    };
  }

  const amount = asObject(node.amount);
  const amountMinor = parseRandToMinor(amount?.quantity);
  const currency = amount?.currency;
  if (amountMinor === null || typeof currency !== "string") {
    return { ok: false, code: "invalid_amount" };
  }

  // The settled amount, when present, must agree with the requested amount.
  const settled = asObject(state?.amount);
  if (settled && settled.quantity !== undefined) {
    const settledMinor = parseRandToMinor(settled.quantity);
    if (settledMinor !== amountMinor || (settled.currency !== undefined && settled.currency !== currency)) {
      return { ok: false, code: "amount_inconsistent" };
    }
  }

  return {
    ok: true,
    payment: {
      provider: "stitch",
      reference,
      status: "succeeded",
      amountMinor,
      currency,
      ...(typeof node.id === "string" ? { providerTransactionId: node.id } : {}),
    },
  };
}

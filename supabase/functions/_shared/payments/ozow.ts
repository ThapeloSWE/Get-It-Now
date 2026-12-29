import { constantTimeEqual, sha512Hex } from "./crypto.ts";
import { parseRandToMinor } from "./money.ts";
import { MAX_REFERENCE_LENGTH, type ParseResult } from "./types.ts";

// Order in which Ozow hashes the notification fields (Hash itself is excluded),
// followed by the merchant private key. The whole string is lowercased, then SHA-512.
export const OZOW_HASH_FIELDS = [
  "SiteCode",
  "TransactionId",
  "TransactionReference",
  "Amount",
  "Status",
  "Optional1",
  "Optional2",
  "Optional3",
  "Optional4",
  "Optional5",
  "CurrencyCode",
  "IsTest",
  "StatusMessage",
] as const;

const KNOWN_FIELDS: ReadonlySet<string> = new Set([...OZOW_HASH_FIELDS, "Hash", "HashCheck"]);

// Rejects repeated known keys so a duplicate cannot differ between hashing and parsing.
export function parseOzowForm(rawBody: string): Record<string, string> | null {
  const params = new URLSearchParams(rawBody);
  const fields: Record<string, string> = {};
  for (const [key, value] of params) {
    if (!KNOWN_FIELDS.has(key)) continue;
    if (key in fields) return null;
    fields[key] = value;
  }
  return fields;
}

export async function verifyOzowHash(
  fields: Record<string, string>,
  privateKey: string,
): Promise<boolean> {
  if (privateKey.length === 0) return false;

  const supplied = (fields.Hash ?? fields.HashCheck ?? "").trim().toLowerCase();
  if (!/^[0-9a-f]{128}$/.test(supplied)) return false;

  const input = (OZOW_HASH_FIELDS.map((name) => fields[name] ?? "").join("") + privateKey)
    .toLowerCase();
  return constantTimeEqual(await sha512Hex(input), supplied);
}

export interface OzowParseOptions {
  siteCode: string;
}

// Call only after verifyOzowHash has succeeded.
export function parseOzowNotification(
  fields: Record<string, string>,
  options: OzowParseOptions,
): ParseResult {
  if (fields.SiteCode !== options.siteCode) return { ok: false, code: "site_code_mismatch" };

  if ((fields.IsTest ?? "").toLowerCase() === "true") {
    return { ok: false, code: "test_payment_rejected" };
  }

  const reference = fields.TransactionReference ?? "";
  if (reference.length === 0 || reference.length > MAX_REFERENCE_LENGTH) {
    return { ok: false, code: "invalid_reference" };
  }

  const status = (fields.Status ?? "").toLowerCase();

  if (status === "complete") {
    const amountMinor = parseRandToMinor(fields.Amount);
    if (amountMinor === null) return { ok: false, code: "invalid_amount" };
    return {
      ok: true,
      payment: {
        provider: "ozow",
        reference,
        status: "succeeded",
        amountMinor,
        currency: fields.CurrencyCode ?? "",
        ...(fields.TransactionId ? { providerTransactionId: fields.TransactionId } : {}),
      },
    };
  }

  if (status === "cancelled" || status === "error" || status === "abandoned") {
    return {
      ok: true,
      payment: { provider: "ozow", reference, status: "failed", amountMinor: null, currency: null },
    };
  }

  // Pending, PendingInvestigation and unknown statuses never move money.
  return {
    ok: true,
    payment: { provider: "ozow", reference, status: "ignored", amountMinor: null, currency: null },
  };
}

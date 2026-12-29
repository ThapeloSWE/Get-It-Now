export type PaymentProvider = "ozow" | "stitch";

export type NormalizedPaymentStatus = "succeeded" | "failed" | "ignored";

// Provider-independent payment notification consumed by the payment-webhook handler.
export interface NormalizedPayment {
  provider: PaymentProvider;
  reference: string;
  status: NormalizedPaymentStatus;
  amountMinor: number | null;
  currency: string | null;
  providerTransactionId?: string;
}

export type ParseResult =
  | { ok: true; payment: NormalizedPayment }
  | { ok: false; code: string };

export const MAX_REFERENCE_LENGTH = 100;

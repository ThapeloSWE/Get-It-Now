import { createHash } from "node:crypto";
import { createHmac, timingSafeEqual } from "node:crypto";

export type CheckoutProvider = "ikhokha" | "ozow" | "stitch" | "wallet";

export interface PaymentSessionInput {
  provider: CheckoutProvider;
  rail: "instant_eft" | "payshap" | "capitec_pay" | "card" | "wallet" | "bnpl" | "apple_pay" | "google_pay";
  reference: string;
  amountMinor: number;
  currency: string;
  successUrl: string;
  cancelUrl: string;
  failureUrl: string;
  notifyUrl: string;
}

export interface PaymentSession {
  paymentUrl: string;
  mode: "live";
}

export class PaymentSessionError extends Error {
  readonly code: "provider_not_configured" | "provider_session_failed";

  constructor(code: "provider_not_configured" | "provider_session_failed") {
    super(code);
    this.code = code;
  }
}

export interface PaymentGatewayAdapter {
  createSession(input: PaymentSessionInput): Promise<PaymentSession>;
}

interface StitchTokenResponse {
  access_token?: unknown;
}

interface StitchGraphqlResponse {
  data?: {
    clientPaymentInitiationRequestCreate?: {
      paymentInitiationRequest?: {
        url?: unknown;
      };
    };
  };
  errors?: unknown;
}

export function verifyIkhokhaHmac(rawBody: string, signature: string, appSecret: string): boolean {
  if (!rawBody || !signature || appSecret.length < 16) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex");
  const supplied = signature.replace(/^sha256=/i, "").trim().toLowerCase();
  const expectedBuffer = Buffer.from(expected, "hex");
  const suppliedBuffer = Buffer.from(supplied, "hex");
  return suppliedBuffer.length === expectedBuffer.length
    && timingSafeEqual(suppliedBuffer, expectedBuffer);
}

export function parseIkhokhaMinorAmount(value: unknown): number | null {
  if (typeof value === "number") return Number.isSafeInteger(value) && value >= 0 ? value : null;
  if (typeof value === "string") {
    const minor = Number(value);
    return Number.isSafeInteger(minor) && minor >= 0 ? minor : null;
  }
  return null;
}

const STITCH_TOKEN_URL = "https://secure.stitch.money/connect/token";
const STITCH_GRAPHQL_URL = "https://api.stitch.money/graphql";

const STITCH_CREATE_PAYMENT_REQUEST = `
  mutation CreatePaymentRequest(
    $amount: MoneyInput!
    $externalReference: String
    $payerReference: String!
    $beneficiaryReference: String!
    $cardEnabled: Boolean!
    $eftEnabled: Boolean!
  ) {
    clientPaymentInitiationRequestCreate(input: {
      amount: $amount
      externalReference: $externalReference
      payerReference: $payerReference
      beneficiaryReference: $beneficiaryReference
      paymentMethods: { card: { enabled: $cardEnabled }, eft: { enabled: $eftEnabled } }
    }) {
      paymentInitiationRequest {
        url
      }
    }
  }
`;

function stitchReference(value: string, prefix: string): string {
  const cleaned = value.replace(/[^A-Za-z0-9]/g, "");
  const limit = prefix === "payer" ? 12 : 20;
  return `${prefix === "payer" ? "GIN" : "GetItNow"}${cleaned}`.slice(0, limit);
}

async function createStitchSession(
  input: PaymentSessionInput,
  clientId: string,
  clientSecret: string,
  fetcher: typeof fetch,
): Promise<PaymentSession> {
  let tokenResponse: Response;
  try {
    tokenResponse = await fetcher(STITCH_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: clientId,
        scope: "client_paymentrequest",
        audience: STITCH_TOKEN_URL,
        client_secret: clientSecret,
      }),
      cache: "no-store",
    });
  } catch {
    throw new PaymentSessionError("provider_session_failed");
  }
  if (!tokenResponse.ok) throw new PaymentSessionError("provider_session_failed");

  let tokenPayload: StitchTokenResponse;
  try {
    tokenPayload = await tokenResponse.json() as StitchTokenResponse;
  } catch {
    throw new PaymentSessionError("provider_session_failed");
  }
  if (typeof tokenPayload.access_token !== "string" || tokenPayload.access_token.length === 0) {
    throw new PaymentSessionError("provider_session_failed");
  }

  let paymentResponse: Response;
  try {
    paymentResponse = await fetcher(STITCH_GRAPHQL_URL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${tokenPayload.access_token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        query: STITCH_CREATE_PAYMENT_REQUEST,
        variables: {
          amount: { quantity: input.amountMinor / 100, currency: input.currency },
          externalReference: input.reference,
          payerReference: stitchReference(input.reference, "payer"),
          beneficiaryReference: stitchReference(input.reference, "beneficiary"),
          cardEnabled: input.rail === "card",
          eftEnabled: input.rail !== "card",
        },
      }),
      cache: "no-store",
    });
  } catch {
    throw new PaymentSessionError("provider_session_failed");
  }
  if (!paymentResponse.ok) throw new PaymentSessionError("provider_session_failed");

  let paymentPayload: StitchGraphqlResponse;
  try {
    paymentPayload = await paymentResponse.json() as StitchGraphqlResponse;
  } catch {
    throw new PaymentSessionError("provider_session_failed");
  }
  if (paymentPayload.errors !== undefined) throw new PaymentSessionError("provider_session_failed");
  const paymentUrl = paymentPayload.data?.clientPaymentInitiationRequestCreate?.paymentInitiationRequest?.url;
  if (typeof paymentUrl !== "string") throw new PaymentSessionError("provider_session_failed");

  let redirect: URL;
  try {
    redirect = new URL(paymentUrl);
  } catch {
    throw new PaymentSessionError("provider_session_failed");
  }
  if (redirect.protocol !== "https:" || redirect.hostname !== "secure.stitch.money") {
    throw new PaymentSessionError("provider_session_failed");
  }
  redirect.searchParams.set("redirect_uri", input.successUrl);
  redirect.searchParams.set("failure_redirect_uri", input.failureUrl);
  return { paymentUrl: redirect.toString(), mode: "live" };
}

export async function createIkhokhaPaymentIntent(
  input: PaymentSessionInput,
  appId: string,
  appSecret: string,
  fetcher: typeof fetch = fetch,
): Promise<PaymentSession> {
  if (!appId || appSecret.length < 16) throw new PaymentSessionError("provider_not_configured");
  if (!["instant_eft","card","apple_pay","google_pay"].includes(input.rail)) throw new PaymentSessionError("provider_session_failed");
  const endpoint = process.env.IKHOKHA_API_URL?.trim() || "https://api.ikhokha.com/ikpay/v1/payments";
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new PaymentSessionError("provider_session_failed");
  }
  if (url.protocol !== "https:") throw new PaymentSessionError("provider_session_failed");
  const body = JSON.stringify({
    amount: input.amountMinor,
    currency: input.currency,
    reference: input.reference,
    rail: input.rail,
    successUrl: input.successUrl,
    cancelUrl: input.cancelUrl,
    failureUrl: input.failureUrl,
    notifyUrl: input.notifyUrl,
  });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", appSecret).update(timestamp + "." + body, "utf8").digest("hex");
  let response: Response;
  try {
    response = await fetcher(url.toString(), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-ikhokha-app-id": appId,
        "x-ikhokha-signature": signature,
        "x-ikhokha-timestamp": timestamp,
        "cache-control": "no-cache",
      },
      body,
      cache: "no-store",
    });
  } catch {
    throw new PaymentSessionError("provider_session_failed");
  }
  if (!response.ok) throw new PaymentSessionError("provider_session_failed");
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new PaymentSessionError("provider_session_failed");
  }
  if (!payload || typeof payload !== "object") throw new PaymentSessionError("provider_session_failed");
  const record = payload as Record<string, unknown>;
  const paymentUrl = record.paymentUrl ?? record.redirectUrl ?? record.url;
  if (typeof paymentUrl !== "string") throw new PaymentSessionError("provider_session_failed");
  try {
    const redirect = new URL(paymentUrl);
    if (redirect.protocol !== "https:") throw new Error();
  } catch {
    throw new PaymentSessionError("provider_session_failed");
  }
  return { paymentUrl: String(paymentUrl), mode: "live" };
}

export function createPaymentGatewayAdapter(
  source: Record<string, string | undefined>,
  fetcher: typeof fetch = fetch,
): PaymentGatewayAdapter {
  const ozowSiteCode = source.OZOW_SITE_CODE?.trim() ?? "";
  const ozowPrivateKey = source.OZOW_PRIVATE_KEY?.trim() ?? "";
  const stitchClientId = source.STITCH_CLIENT_ID?.trim() ?? "";
  const stitchClientSecret = source.STITCH_CLIENT_SECRET?.trim() ?? "";
  const ikhAppId = source.IKHOKHA_APP_ID?.trim() ?? "";
  const ikhAppSecret = source.IKHOKHA_APP_SECRET?.trim() ?? "";

  return {
    async createSession(input) {
      if (!input.reference || !Number.isSafeInteger(input.amountMinor) || input.amountMinor <= 0 || input.currency !== "ZAR") {
        throw new PaymentSessionError("provider_session_failed");
      }

      if (input.provider === "ikhokha") {
        return createIkhokhaPaymentIntent(input, ikhAppId, ikhAppSecret, fetcher);
      }

      if (input.provider === "ozow") {
        if (input.rail === "card") throw new PaymentSessionError("provider_session_failed");
        if (!ozowSiteCode || ozowPrivateKey.length < 16) {
          throw new PaymentSessionError("provider_not_configured");
        }
        const params = new URLSearchParams({
          SiteCode: ozowSiteCode,
          CountryCode: "ZA",
          CurrencyCode: input.currency,
          Amount: (input.amountMinor / 100).toFixed(2),
          TransactionReference: input.reference,
          BankReference: input.reference,
          Optional1: "",
          Optional2: "",
          Optional3: "",
          Optional4: "",
          Optional5: "",
          CancelUrl: input.cancelUrl,
          ErrorUrl: input.failureUrl,
          SuccessUrl: input.successUrl,
          NotifyUrl: input.notifyUrl,
          IsTest: "false",
        });
        const hashInput = [
          params.get("SiteCode"), params.get("CountryCode"), params.get("CurrencyCode"),
          params.get("Amount"), params.get("TransactionReference"), params.get("BankReference"),
          params.get("Optional1"), params.get("Optional2"), params.get("Optional3"),
          params.get("Optional4"), params.get("Optional5"), params.get("CancelUrl"),
          params.get("ErrorUrl"), params.get("SuccessUrl"), params.get("NotifyUrl"),
          params.get("IsTest"), ozowPrivateKey,
        ].join("").toLowerCase();
        params.set("HashCheck", createHash("sha512").update(hashInput).digest("hex"));
        return { paymentUrl: `https://pay.ozow.com/?${params.toString()}`, mode: "live" };
      }

      if (input.provider === "wallet") {
        throw new PaymentSessionError("provider_session_failed");
      }

      if (!stitchClientId || !stitchClientSecret) {
        throw new PaymentSessionError("provider_not_configured");
      }
      if (input.rail === "instant_eft") throw new PaymentSessionError("provider_session_failed");
      return createStitchSession(input, stitchClientId, stitchClientSecret, fetcher);
    },
  };
}

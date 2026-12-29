import { createCipheriv, createHash, createHmac } from "node:crypto";

export interface DiscoveryEftInstruction {
  recipientType: "vendor" | "driver";
  recipientName: string;
  bankSnapshot: Record<string, unknown>;
  orderId: string | null;
  bookingId: string | null;
  netMinor: number;
  recipientId?: string;
  itemId?: string;
  payoutSpeed?: "nedbank_eft_batch" | "interbank_eft_batch" | "instant_payshap_rtc" | "instant_ozow_stitch" | "restock_float_credit";
}

export type PayoutRail = "ozow_payout" | "stitch_payout";
export type PayoutStatus = "processing" | "completed" | "failed";

export interface ProviderPayoutResult {
  providerTxId: string;
  status: PayoutStatus;
}

export class PayoutGatewayError extends Error {
  readonly code: "provider_not_configured" | "provider_request_failed" | "unsupported_bank" | "unsupported_payout_mode";
  readonly missingEnvironment: string[];

  constructor(
    code: PayoutGatewayError["code"],
    missingEnvironment: string[] = [],
  ) {
    super(code);
    this.code = code;
    this.missingEnvironment = missingEnvironment;
  }
}

const OZOW_PAYOUTS_URL = "https://payoutsapi.ozow.com/v1";
const STITCH_TOKEN_URL = "https://secure.stitch.money/connect/token";
const STITCH_GRAPHQL_URL = "https://api.stitch.money/graphql";

interface ProviderConfig {
  ozowApiKey: string;
  ozowSiteCode: string;
  ozowPrivateKey: string;
  ozowNotifyUrl: string;
  stitchClientId: string;
  stitchClientSecret: string;
}

function providerConfig(source: Record<string, string | undefined>): ProviderConfig {
  return {
    ozowApiKey: source.OZOW_API_KEY?.trim() ?? "",
    ozowSiteCode: source.OZOW_SITE_CODE?.trim() ?? "",
    ozowPrivateKey: source.OZOW_PRIVATE_KEY?.trim() ?? "",
    ozowNotifyUrl: source.OZOW_PAYOUT_NOTIFY_URL?.trim() ?? "",
    stitchClientId: source.STITCH_CLIENT_ID?.trim() ?? "",
    stitchClientSecret: source.STITCH_CLIENT_SECRET?.trim() ?? "",
  };
}

function requiredEnvironment(config: ProviderConfig, rail: PayoutRail): string[] {
  if (rail === "ozow_payout") {
    return [
      ...(!config.ozowApiKey ? ["OZOW_API_KEY"] : []),
      ...(!config.ozowSiteCode ? ["OZOW_SITE_CODE"] : []),
      ...(!config.ozowPrivateKey ? ["OZOW_PRIVATE_KEY"] : []),
      ...(!config.ozowNotifyUrl ? ["OZOW_PAYOUT_NOTIFY_URL"] : []),
    ];
  }
  return [
    ...(!config.stitchClientId ? ["STITCH_CLIENT_ID"] : []),
    ...(!config.stitchClientSecret ? ["STITCH_CLIENT_SECRET"] : []),
  ];
}

function requiredText(value: unknown, maximum: number): string {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > maximum) {
    throw new PayoutGatewayError("provider_request_failed");
  }
  return value.trim();
}

function amountRand(minor: number): string {
  if (!Number.isSafeInteger(minor) || minor <= 0) throw new PayoutGatewayError("provider_request_failed");
  return (minor / 100).toFixed(2);
}

function requiredAmount(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    throw new PayoutGatewayError("provider_request_failed");
  }
  return value;
}

function payoutEncryptionKey(privateKey: string, disbursementId: string, itemId: string): string {
  return createHmac("sha256", privateKey).update(`${disbursementId}:${itemId}`).digest("hex").slice(0, 32);
}

function encryptOzowAccountNumber(accountNumber: string, encryptionKey: string, reference: string, amount: string): string {
  const key = Buffer.from(encryptionKey, "utf8");
  if (key.length !== 32) throw new PayoutGatewayError("provider_request_failed");
  const ivText = createHash("sha512")
    .update(`${reference}${amount}${encryptionKey}`.toLowerCase())
    .digest("hex")
    .slice(0, 16);
  const cipher = createCipheriv("aes-256-cbc", key, Buffer.from(ivText, "utf8"));
  return Buffer.concat([cipher.update(accountNumber, "utf8"), cipher.final()]).toString("base64");
}

function ozowRequestHash(fields: Record<string, string>, privateKey: string): string {
  const signedFields = [
    "SiteCode", "PayoutId", "Amount", "MerchantReference", "CustomerBankReference",
    "NotifyUrl", "BankGroupId", "AccountNumber", "BranchCode", "IsRtc",
  ];
  if (signedFields.some((field) => typeof fields[field] !== "string")) {
    throw new PayoutGatewayError("provider_request_failed");
  }
  const value = `${signedFields.map((field) => fields[field]).join("")}${privateKey}`.toLowerCase();
  return createHash("sha512").update(value).digest("hex");
}

function normalizeBankName(value: unknown): string {
  return typeof value === "string" ? value.toLowerCase().replace(/[^a-z0-9]/g, "") : "";
}

async function ozowBankGroupId(
  bankName: unknown,
  config: ProviderConfig,
  fetcher: typeof fetch,
): Promise<string> {
  const wanted = normalizeBankName(bankName);
  if (!wanted) throw new PayoutGatewayError("unsupported_bank");
  let response: Response;
  try {
    response = await fetcher(`${OZOW_PAYOUTS_URL}/getavailablebanks`, {
      method: "GET",
      headers: { ApiKey: config.ozowApiKey, SiteCode: config.ozowSiteCode },
      cache: "no-store",
    });
  } catch {
    throw new PayoutGatewayError("provider_request_failed");
  }
  if (!response.ok) throw new PayoutGatewayError("provider_request_failed");
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new PayoutGatewayError("provider_request_failed");
  }
  const banks = Array.isArray(payload)
    ? payload
    : typeof payload === "object" && payload !== null && "banks" in payload && Array.isArray(payload.banks)
      ? payload.banks : [];
  const match = banks.find((candidate) => {
    if (typeof candidate !== "object" || candidate === null) return false;
    const row = candidate as Record<string, unknown>;
    return normalizeBankName(row.bankName ?? row.name ?? row.bankGroupName) === wanted;
  });
  if (!match || typeof match !== "object") throw new PayoutGatewayError("unsupported_bank");
  const row = match as Record<string, unknown>;
  const bankGroupId = row.bankGroupId ?? row.id;
  if (typeof bankGroupId !== "string" && typeof bankGroupId !== "number") {
    throw new PayoutGatewayError("provider_request_failed");
  }
  return String(bankGroupId);
}

interface OzowResponse {
  payoutId?: unknown;
  PayoutId?: unknown;
  status?: unknown;
  Status?: unknown;
  amount?: unknown;
  Amount?: unknown;
  merchantReference?: unknown;
  MerchantReference?: unknown;
}

function ozowStatus(value: unknown): PayoutStatus {
  const status = String(value ?? "").toLowerCase();
  if (["5", "completed", "complete", "paid", "success"].includes(status)) return "completed";
  if (["4", "90", "99", "failed", "error", "rejected", "cancelled"].includes(status)) return "failed";
  if (["1", "2", "3", "6", "7", "queued", "processing", "pending", "received"].includes(status)) return "processing";
  throw new PayoutGatewayError("provider_request_failed");
}

async function submitOzowPayout(
  input: DiscoveryEftInstruction & { disbursementId: string },
  config: ProviderConfig,
  fetcher: typeof fetch,
): Promise<ProviderPayoutResult> {
  const itemId = requiredText(input.itemId, 80);
  requiredText(input.recipientName, 100);
  const bankName = requiredText(input.bankSnapshot.bankName, 100);
  const accountHolder = requiredText(input.bankSnapshot.accountHolder, 100);
  const accountNumber = requiredText(input.bankSnapshot.accountNumber, 34);
  const branchCode = requiredText(input.bankSnapshot.branchCode, 20);
  const accountType = requiredText(input.bankSnapshot.accountType, 32);
  const netMinor = requiredAmount(input.netMinor);
  const amount = amountRand(netMinor);
  const bankGroupId = await ozowBankGroupId(bankName, config, fetcher);
  const encryptionKey = payoutEncryptionKey(config.ozowPrivateKey, input.disbursementId, itemId);
  const payoutId = `GIN${createHash("sha256").update(`${input.disbursementId}:${itemId}`).digest("hex").slice(0, 16)}`;
  const merchantReference = `GIN${createHash("sha256").update(`${input.disbursementId}:${itemId}`).digest("hex").slice(0, 16)}`;
  const fields: Record<string, string> = {
    SiteCode: config.ozowSiteCode,
    PayoutId: payoutId,
    Amount: amount,
    MerchantReference: merchantReference,
    CustomerBankReference: "GetItNow",
    NotifyUrl: config.ozowNotifyUrl,
    BankGroupId: bankGroupId,
    AccountNumber: encryptOzowAccountNumber(accountNumber, encryptionKey, merchantReference, amount),
    BranchCode: branchCode,
    AccountHolderName: accountHolder,
    AccountType: accountType,
    IsRtc: input.payoutSpeed === "instant_payshap_rtc" || input.payoutSpeed === "instant_ozow_stitch" ? "true" : "false",
  };
  fields.HashCheck = ozowRequestHash(fields, config.ozowPrivateKey);
  let response: Response;
  try {
    response = await fetcher(`${OZOW_PAYOUTS_URL}/requestpayout`, {
      method: "POST",
      headers: {
        ApiKey: config.ozowApiKey,
        SiteCode: config.ozowSiteCode,
        "content-type": "application/json",
      },
      body: JSON.stringify(fields),
      cache: "no-store",
    });
  } catch {
    throw new PayoutGatewayError("provider_request_failed");
  }
  if (!response.ok) throw new PayoutGatewayError("provider_request_failed");
  let payload: OzowResponse;
  try {
    payload = await response.json() as OzowResponse;
  } catch {
    throw new PayoutGatewayError("provider_request_failed");
  }
  const returnedId = payload.payoutId ?? payload.PayoutId;
  if (typeof returnedId !== "string" || returnedId !== payoutId) {
    throw new PayoutGatewayError("provider_request_failed");
  }
  const statusValue = payload.status ?? payload.Status;
  const status = statusValue === undefined ? "processing" : ozowStatus(statusValue);
  return { providerTxId: payoutId, status };
}

async function getOzowPayoutStatus(
  providerTxId: string,
  config: ProviderConfig,
  fetcher: typeof fetch,
): Promise<ProviderPayoutResult> {
  const payoutId = requiredText(providerTxId, 100);
  const url = new URL(`${OZOW_PAYOUTS_URL}/getpayout`);
  url.searchParams.set("payoutId", payoutId);
  let response: Response;
  try {
    response = await fetcher(url.toString(), {
      method: "GET",
      headers: { ApiKey: config.ozowApiKey, SiteCode: config.ozowSiteCode },
      cache: "no-store",
    });
  } catch {
    throw new PayoutGatewayError("provider_request_failed");
  }
  if (!response.ok) throw new PayoutGatewayError("provider_request_failed");
  let payload: OzowResponse;
  try {
    payload = await response.json() as OzowResponse;
  } catch {
    throw new PayoutGatewayError("provider_request_failed");
  }
  const returnedId = payload.payoutId ?? payload.PayoutId;
  if (returnedId !== payoutId) throw new PayoutGatewayError("provider_request_failed");
  return { providerTxId: payoutId, status: ozowStatus(payload.status ?? payload.Status) };
}

interface StitchTokenResponse { access_token?: unknown; }
interface StitchGraphqlResponse {
  data?: {
    clientDisbursementCreate?: {
      disbursement?: { id?: unknown; status?: { __typename?: unknown } };
    };
    node?: { id?: unknown; status?: { __typename?: unknown } };
  };
  errors?: unknown;
}

const STITCH_CREATE_DISBURSEMENT = `
  mutation CreateDisbursement($input: ClientDisbursementCreateInput!) {
    clientDisbursementCreate(input: $input) {
      disbursement {
        id
        status {
          ... on DisbursementPending { __typename }
          ... on DisbursementSubmitted { __typename }
          ... on DisbursementCompleted { __typename }
          ... on DisbursementError { __typename }
          ... on DisbursementPaused { __typename }
          ... on DisbursementReversed { __typename }
        }
      }
    }
  }
`;
const STITCH_GET_DISBURSEMENT = `
  query GetDisbursement($id: ID!) {
    node(id: $id) {
      ... on Disbursement {
        id
        status {
          ... on DisbursementPending { __typename }
          ... on DisbursementSubmitted { __typename }
          ... on DisbursementCompleted { __typename }
          ... on DisbursementError { __typename }
          ... on DisbursementPaused { __typename }
          ... on DisbursementReversed { __typename }
        }
      }
    }
  }
`;

const STITCH_BANK_IDS: Record<string, string> = {
  absa: "absa",
  african: "african_bank",
  capitec: "capitec",
  discovery: "discovery_bank",
  fnb: "fnb",
  grindrod: "grindrod_bank",
  investec: "investec",
  nedbank: "nedbank",
  sasfin: "sasfin_bank",
  standard: "standard_bank",
  tyme: "tymebank",
  bidvest: "za_bidvest",
  access: "za_access_bank",
  citibank: "za_citibank",
  ubank: "za_u_bank",
  mercantile: "za_mercantile_bank",
  postbank: "za_postbank",
  hbz: "za_hbz_bank",
  oldmutual: "za_old_mutual_bank",
  hsbc: "za_hsbc",
  people: "za_people_bank",
  standardchartered: "za_standard_chartered_bank",
  unibank: "za_unibank",
  albaraka: "za_albaraka_bank",
  statebankofindia: "za_state_bank_of_india",
  bankzero: "za_bank_zero",
};

function stitchBankId(value: unknown): string {
  const normalized = normalizeBankName(value).replace(/bank$/, "");
  const id = STITCH_BANK_IDS[normalized];
  if (!id) throw new PayoutGatewayError("unsupported_bank");
  return id;
}

async function getStitchToken(
  config: ProviderConfig,
  fetcher: typeof fetch,
): Promise<string> {
  let response: Response;
  try {
    response = await fetcher(STITCH_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: config.stitchClientId,
        client_secret: config.stitchClientSecret,
        scope: "client_disbursement",
        audience: STITCH_TOKEN_URL,
      }),
      cache: "no-store",
    });
  } catch {
    throw new PayoutGatewayError("provider_request_failed");
  }
  if (!response.ok) throw new PayoutGatewayError("provider_request_failed");
  let token: StitchTokenResponse;
  try {
    token = await response.json() as StitchTokenResponse;
  } catch {
    throw new PayoutGatewayError("provider_request_failed");
  }
  if (typeof token.access_token !== "string" || !token.access_token) {
    throw new PayoutGatewayError("provider_request_failed");
  }
  return token.access_token;
}

function stitchStatus(value: unknown): PayoutStatus {
  const status = String(value ?? "").toLowerCase();
  if (status.includes("completed") || status.includes("settled")) return "completed";
  if (status.includes("error") || status.includes("reversed")
    || status.includes("failed") || status.includes("rejected") || status.includes("cancelled")) return "failed";
  if (status.includes("pending") || status.includes("processing") || status.includes("submitted")) return "processing";
  if (status.includes("paused")) return "processing";
  throw new PayoutGatewayError("provider_request_failed");
}

async function stitchGraphql(
  token: string,
  query: string,
  variables: Record<string, unknown>,
  fetcher: typeof fetch,
): Promise<StitchGraphqlResponse> {
  let response: Response;
  try {
    response = await fetcher(STITCH_GRAPHQL_URL, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ query, variables }),
      cache: "no-store",
    });
  } catch {
    throw new PayoutGatewayError("provider_request_failed");
  }
  if (!response.ok) throw new PayoutGatewayError("provider_request_failed");
  let payload: StitchGraphqlResponse;
  try {
    payload = await response.json() as StitchGraphqlResponse;
  } catch {
    throw new PayoutGatewayError("provider_request_failed");
  }
  if (payload.errors !== undefined) throw new PayoutGatewayError("provider_request_failed");
  return payload;
}

async function submitStitchPayout(
  input: DiscoveryEftInstruction & { disbursementId: string },
  config: ProviderConfig,
  fetcher: typeof fetch,
): Promise<ProviderPayoutResult> {
  if (!input.payoutSpeed) throw new PayoutGatewayError("unsupported_payout_mode");
  const type = input.payoutSpeed === "nedbank_eft_batch" || input.payoutSpeed === "interbank_eft_batch" ? "DEFAULT" : "INSTANT";
  const amountMinor = requiredAmount(input.netMinor);
  const recipientName = requiredText(input.bankSnapshot.accountHolder ?? input.recipientName, 20);
  const accountNumber = requiredText(input.bankSnapshot.accountNumber, 34);
  const accountType = requiredText(input.bankSnapshot.accountType, 32).toLowerCase();
  if (!["current", "savings", "credit", "loan", "investment", "other", "unknown"].includes(accountType)) {
    throw new PayoutGatewayError("unsupported_payout_mode");
  }
  const bankId = stitchBankId(input.bankSnapshot.bankName);
  const recipientEmail = typeof input.bankSnapshot.email === "string" ? input.bankSnapshot.email.trim() : "";
  const recipientPhone = typeof input.bankSnapshot.phone === "string" ? input.bankSnapshot.phone.trim() : "";
  if (!recipientEmail && !recipientPhone) throw new PayoutGatewayError("provider_request_failed");
  const token = await getStitchToken(config, fetcher);
  const itemId = requiredText(input.itemId, 80);
  const recipientId = requiredText(input.recipientId, 80);
  const nonce = createHash("sha256").update(`${input.disbursementId}:${itemId}`).digest("hex");
  const payload = await stitchGraphql(token, STITCH_CREATE_DISBURSEMENT, {
    input: {
      amount: { quantity: amountRand(amountMinor), currency: "ZAR" },
      externalReference: requiredText(input.disbursementId, 80),
      beneficiaryReference: `GIN${createHash("sha256").update(itemId).digest("hex").slice(0, 17)}`,
      nonce,
      disbursementType: type,
      bankBeneficiary: {
        name: recipientName,
        bankAccount: { accountNumber, accountType, bankId },
      },
      recipientAccountHolder: {
        name: recipientName,
        ...(recipientEmail ? { email: recipientEmail } : { phoneNumber: recipientPhone }),
        payeeId: recipientId,
      },
    },
  }, fetcher);
  const disbursement = payload.data?.clientDisbursementCreate?.disbursement;
  if (typeof disbursement?.id !== "string" || !disbursement.id) {
    throw new PayoutGatewayError("provider_request_failed");
  }
  return {
    providerTxId: disbursement.id,
    status: disbursement.status?.__typename === undefined ? "processing" : stitchStatus(disbursement.status.__typename),
  };
}

async function getStitchPayoutStatus(
  providerTxId: string,
  config: ProviderConfig,
  fetcher: typeof fetch,
): Promise<ProviderPayoutResult> {
  const id = requiredText(providerTxId, 200);
  const token = await getStitchToken(config, fetcher);
  const payload = await stitchGraphql(token, STITCH_GET_DISBURSEMENT, { id }, fetcher);
  const disbursement = payload.data?.node;
  if (disbursement?.id !== id) throw new PayoutGatewayError("provider_request_failed");
  return {
    providerTxId: id,
    status: stitchStatus(disbursement.status?.__typename),
  };
}

export function createPayoutGatewayAdapter(
  source: Record<string, string | undefined>,
  fetcher: typeof fetch = fetch,
) {
  const config = providerConfig(source);
  return {
    missingEnvironment(rail: PayoutRail): string[] {
      return requiredEnvironment(config, rail);
    },
    async submit(
      rail: PayoutRail,
      input: DiscoveryEftInstruction & { disbursementId: string },
    ): Promise<ProviderPayoutResult> {
      const missing = requiredEnvironment(config, rail);
      if (missing.length > 0) throw new PayoutGatewayError("provider_not_configured", missing);
      if (rail === "ozow_payout") return submitOzowPayout(input, config, fetcher);
      return submitStitchPayout(input, config, fetcher);
    },
    async status(rail: PayoutRail, providerTxId: string): Promise<ProviderPayoutResult> {
      const missing = requiredEnvironment(config, rail);
      if (missing.length > 0) throw new PayoutGatewayError("provider_not_configured", missing);
      if (rail === "ozow_payout") return getOzowPayoutStatus(providerTxId, config, fetcher);
      return getStitchPayoutStatus(providerTxId, config, fetcher);
    },
  };
}

function csvCell(value: unknown): string {
  let text = String(value ?? "");
  if (/^[\s]*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function createDiscoveryEftBatchCsv(batchReference: string, instructions: DiscoveryEftInstruction[]): string {
  if (!/^GIN-DISB-[0-9a-f]{32}$/i.test(batchReference)) throw new Error("invalid_batch_reference");
  if (instructions.length < 1 || instructions.length > 500) throw new Error("invalid_batch_size");
  const rows: unknown[][] = [
    ["batch_reference", "recipient_type", "recipient_name", "bank_name", "account_holder", "account_number", "branch_code", "account_type", "order_id", "booking_id", "net_minor", "currency"],
    ...instructions.map((item) => {
      if (!Number.isSafeInteger(item.netMinor) || item.netMinor <= 0) throw new Error("invalid_net_minor");
      return [
        batchReference, item.recipientType, item.recipientName,
        item.bankSnapshot.bankName, item.bankSnapshot.accountHolder,
        item.bankSnapshot.accountNumber, item.bankSnapshot.branchCode,
        item.bankSnapshot.accountType, item.orderId, item.bookingId, item.netMinor, "ZAR",
      ];
    }),
  ];
  return rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
}

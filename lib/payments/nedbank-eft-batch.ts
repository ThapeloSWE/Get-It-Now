export type NedbankEftPayoutSpeed =
  | "nedbank_eft_batch"
  | "interbank_eft_batch"
  | "instant_payshap_rtc"
  | "instant_ozow_stitch"
  | "restock_float_credit";

export interface NedbankBulkPaymentInstruction {
  accountNumber: string;
  accountHolderName: string;
  branchCode: string;
  amountMinor: number;
  statementDescription: string;
  email: string;
}

export function excludeCancelledOrderPayouts<T extends { order_id: string | null }>(
  items: T[],
  cancelledOrderIds: ReadonlySet<string>,
): T[] {
  return items.filter((item) => item.order_id === null || !cancelledOrderIds.has(item.order_id));
}

export const SOUTH_AFRICAN_BRANCH_CODES: Readonly<Record<string, string>> = {
  "STANDARD_BANK": "051001",
  "FNB": "250655",
  "ABSA": "632005",
  "NEDBANK": "198765",
  "CAPITEC": "470010",
  "DISCOVERY": "679000",
};

export const RECIPIENT_PAID_PAYOUT_FEES_MINOR: Readonly<Record<NedbankEftPayoutSpeed, number>> = {
  nedbank_eft_batch: 200,
  interbank_eft_batch: 450,
  instant_payshap_rtc: 750,
  instant_ozow_stitch: 1350,
  restock_float_credit: 0,
};

const PROHIBITED_EFT_CHARACTERS = /[^A-Za-z0-9 ]/g;

export function sanitizeNedbankEftText(value: unknown, maximum = 160): string {
  if (typeof value !== "string") throw new Error("invalid_eft_text");
  const sanitized = value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(PROHIBITED_EFT_CHARACTERS, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!sanitized || sanitized.length > maximum) throw new Error("invalid_eft_text");
  return sanitized;
}

export function lookupSouthAfricanBranchCode(bankName: unknown): string {
  if (typeof bankName !== "string") throw new Error("invalid_branch_bank");
  const normalized = bankName.toUpperCase().replace(/[^A-Z]/g, "_");
  if (normalized.includes("STANDARD")) return SOUTH_AFRICAN_BRANCH_CODES["STANDARD_BANK"] ?? "";
  if (normalized.includes("FNB")) return SOUTH_AFRICAN_BRANCH_CODES["FNB"] ?? "";
  if (normalized.includes("ABSA")) return SOUTH_AFRICAN_BRANCH_CODES["ABSA"] ?? "";
  if (normalized.includes("NEDBANK")) return SOUTH_AFRICAN_BRANCH_CODES["NEDBANK"] ?? "";
  if (normalized.includes("CAPITEC")) return SOUTH_AFRICAN_BRANCH_CODES["CAPITEC"] ?? "";
  if (normalized.includes("DISCOVERY")) return SOUTH_AFRICAN_BRANCH_CODES["DISCOVERY"] ?? "";
  throw new Error("unsupported_branch_bank");
}

export function createNedbankBulkPaymentsCsv(instructions: NedbankBulkPaymentInstruction[]): string {
  if (instructions.length < 1 || instructions.length > 2000) throw new Error("invalid_eft_batch_size");
  const rows = instructions.map((instruction) => {
    if (!/^\d{6,20}$/.test(instruction.accountNumber)) throw new Error("invalid_eft_account");
    if (!Number.isSafeInteger(instruction.amountMinor) || instruction.amountMinor <= 0) {
      throw new Error("invalid_eft_amount");
    }
    if (!/^\d{6}$/.test(instruction.branchCode)) throw new Error("invalid_eft_branch_code");
    if (typeof instruction.email !== "string"
      || !/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(instruction.email)
      || instruction.email.length > 254) {
      throw new Error("recipient_email_required");
    }
    return [
      instruction.accountNumber,
      sanitizeNedbankEftText(instruction.accountHolderName, 35),
      instruction.branchCode,
      (instruction.amountMinor / 100).toFixed(2),
      sanitizeNedbankEftText(instruction.statementDescription, 35),
      "1",
      instruction.email.trim(),
    ];
  });
  return rows.map((row) => row.join(",")).join("\r\n");
}

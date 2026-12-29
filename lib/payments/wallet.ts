export type WalletEntryType = "credit_topup" | "credit_refund" | "credit_referral" | "debit_checkout";

export interface WalletLedgerBalanceEntry {
  entry_type: WalletEntryType;
  amount_minor: number;
  balance_after_minor: number;
}

export function walletBalanceAfterEntry(
  balanceBeforeMinor: number,
  entryType: WalletEntryType,
  amountMinor: number,
): number | null {
  if (!Number.isSafeInteger(balanceBeforeMinor) || balanceBeforeMinor < 0
    || !Number.isSafeInteger(amountMinor) || amountMinor <= 0) return null;
  const isCredit = entryType === "credit_topup" || entryType === "credit_refund" || entryType === "credit_referral";
  const next = balanceBeforeMinor + (isCredit ? amountMinor : -amountMinor);
  return Number.isSafeInteger(next) && next >= 0 ? next : null;
}

export function isWalletLedgerChainConsistent(
  currentBalanceMinor: number,
  newestFirst: WalletLedgerBalanceEntry[],
): boolean {
  if (!Number.isSafeInteger(currentBalanceMinor) || currentBalanceMinor < 0) return false;
  if (newestFirst.length === 0) return true;
  if (newestFirst[0]?.balance_after_minor !== currentBalanceMinor) return false;
  for (let index = 0; index < newestFirst.length - 1; index++) {
    const newer = newestFirst[index];
    const older = newestFirst[index + 1];
    if (!newer || !older) return false;
    const expected = walletBalanceAfterEntry(older.balance_after_minor, newer.entry_type, newer.amount_minor);
    if (expected !== newer.balance_after_minor) return false;
  }
  return true;
}

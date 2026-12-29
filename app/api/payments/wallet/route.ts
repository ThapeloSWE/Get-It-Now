import { z } from "zod";
import { createClient } from "@supabase/supabase-js";
import { isWalletLedgerChainConsistent, type WalletEntryType } from "../../../../lib/payments/wallet.ts";
import { isSameOriginSubmission } from "../../../../lib/server/early-access.ts";
import { requireAdminApi } from "../../../../lib/server/admin-api.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function respond(status: number, body: Record<string, unknown>): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

function isWalletEntryType(value: string): value is WalletEntryType {
  return ["credit_topup", "credit_refund", "credit_referral", "debit_checkout"].includes(value);
}

const walletCreditSchema = z.object({
  user_id: z.string().uuid(),
  amount_minor: z.number().int().positive(),
  entry_type: z.enum(["credit_refund", "credit_referral"]),
  reference: z.string().trim().min(1).max(200),
  description: z.string().trim().min(1).max(300),
}).strict();

export async function GET(request: Request): Promise<Response> {
  const authorization = request.headers.get("authorization") ?? "";
  const tokenMatch = /^Bearer\s+(\S+)$/i.exec(authorization);
  if (!tokenMatch?.[1]) return respond(401, { error: "unauthorized" });

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ?? "";
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";
  if (!supabaseUrl || serviceRoleKey.length < 20) return respond(503, { error: "service_unavailable" });

  let url: URL;
  try {
    url = new URL(supabaseUrl);
  } catch {
    return respond(503, { error: "service_unavailable" });
  }
  const admin = createClient(url.toString(), serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userResult, error: authError } = await admin.auth.getUser(tokenMatch[1]);
  if (authError || !userResult.user) return respond(401, { error: "unauthorized" });

  const { data, error } = await admin
    .from("profiles")
    .select("wallet_balance_minor")
    .eq("id", userResult.user.id)
    .single();
  if (error || !data || !Number.isSafeInteger(data.wallet_balance_minor) || data.wallet_balance_minor < 0) {
    return respond(503, { error: "wallet_unavailable" });
  }
  const { data: ledger, error: ledgerError } = await admin
    .from("wallet_ledger")
    .select("id, entry_type, amount_minor, balance_after_minor, description, created_at")
    .eq("user_id", userResult.user.id)
    .order("created_at", { ascending: false })
    .limit(25);
  if (ledgerError) return respond(503, { error: "wallet_unavailable" });
  const validLedger = (ledger ?? []).filter((entry): entry is typeof entry & { entry_type: WalletEntryType } =>
    isWalletEntryType(entry.entry_type),
  );
  if (validLedger.length !== (ledger ?? []).length) {
    return respond(503, { error: "wallet_ledger_inconsistent" });
  }
  const balanceEntries = validLedger.map((entry) => ({
    entry_type: entry.entry_type,
    amount_minor: Number(entry.amount_minor),
    balance_after_minor: Number(entry.balance_after_minor),
  }));
  if (!isWalletLedgerChainConsistent(data.wallet_balance_minor, balanceEntries)) {
    return respond(503, { error: "wallet_ledger_inconsistent" });
  }
  return respond(200, {
    wallet_balance_minor: data.wallet_balance_minor,
    currency: "ZAR",
    ledger: ledger ?? [],
  });
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return respond(403, { error: "origin_not_allowed" });
  let body: unknown;
  try { body = await request.json(); } catch { return respond(400, { error: "invalid_body" }); }
  const parsed = walletCreditSchema.safeParse(body);
  if (!parsed.success) return respond(400, { error: "invalid_wallet_credit" });
  const context = await requireAdminApi();
  if (context instanceof Response) return context;
  const { data, error } = await context.supabase.rpc("apply_wallet_credit", {
    p_user_id: parsed.data.user_id,
    p_amount_minor: parsed.data.amount_minor,
    p_entry_type: parsed.data.entry_type,
    p_reference: parsed.data.reference,
    p_description: parsed.data.description,
  });
  if (error) {
    const code = error.message.match(/(master_admin_required|invalid_wallet_credit|wallet_profile_not_found|wallet_credit_idempotency_conflict)/)?.[1];
    return respond(code ? 409 : 503, { error: code ?? "wallet_credit_failed" });
  }
  return respond(200, { result: data });
}

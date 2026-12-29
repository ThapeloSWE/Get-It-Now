import { z } from "zod";
import { isSameOriginSubmission } from "../../../../lib/server/early-access.ts";
import { requireAdminApi } from "../../../../lib/server/admin-api.ts";
import {
  createDiscoveryEftBatchCsv,
  createPayoutGatewayAdapter,
  PayoutGatewayError,
  type DiscoveryEftInstruction,
  type PayoutRail,
  type PayoutStatus,
} from "../../../../lib/payments/payouts.ts";
import {
  createNedbankBulkPaymentsCsv,
  excludeCancelledOrderPayouts,
  lookupSouthAfricanBranchCode,
  type NedbankBulkPaymentInstruction,
} from "../../../../lib/payments/nedbank-eft-batch.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "cache-control": "no-store" };
const itemSchema = z.object({
  recipientType: z.enum(["vendor", "driver"]),
  recipientId: z.string().uuid(),
  netMinor: z.number().int().positive(),
  orderId: z.string().uuid().optional(),
  bookingId: z.string().uuid().optional(),
  vendorPayoutRequestId: z.string().uuid().optional(),
  driverPayoutRequestId: z.string().uuid().optional(),
}).strict().refine((item) => [
  item.orderId, item.bookingId, item.vendorPayoutRequestId, item.driverPayoutRequestId,
].filter(Boolean).length === 1);
const batchSchema = z.object({
  rail: z.enum(["nedbank_eft_batch", "discovery_eft_batch", "ozow_payout", "stitch_payout"]),
  items: z.array(itemSchema).min(1).max(2000),
}).strict();
const pendingBatchesSchema = z.object({
  action: z.literal("create_pending_batches"),
  recipientType: z.enum(["vendor", "driver"]),
  rail: z.enum(["nedbank_eft_batch", "discovery_eft_batch"]),
}).strict();
const postSchema = z.union([pendingBatchesSchema, batchSchema]);
const settlementSchema = z.object({
  id: z.string().uuid(),
  providerTxId: z.string().trim().min(1).max(200).nullable().optional(),
  bankReference: z.string().trim().min(1).max(120),
}).strict();
const providerRefreshSchema = z.object({
  action: z.literal("refresh_provider"),
  id: z.string().uuid(),
}).strict();
const patchSchema = z.union([providerRefreshSchema, settlementSchema]);

function providerItems(value: unknown): Array<{ itemId: string; providerTxId: string; status: PayoutStatus }> | null {
  if (typeof value !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return null;
    const items = parsed.filter((item): item is { itemId: string; providerTxId: string; status: PayoutStatus } =>
      typeof item === "object" && item !== null
      && "itemId" in item && typeof item.itemId === "string"
      && "providerTxId" in item && typeof item.providerTxId === "string"
      && "status" in item && ["processing", "completed", "failed"].includes(String(item.status)),
    );
    return items.length === parsed.length ? items : null;
  } catch {
    return null;
  }
}

function combinedStatus(items: Array<{ status: PayoutStatus }>): PayoutStatus {
  if (items.some((item) => item.status === "failed")) return "failed";
  if (items.every((item) => item.status === "completed")) return "completed";
  return "processing";
}

function payoutErrorResponse(error: unknown): Response {
  if (error instanceof PayoutGatewayError) {
    return Response.json({
      error: error.code,
      ...(error.missingEnvironment.length ? { missing_environment: error.missingEnvironment } : {}),
    }, { status: error.code === "provider_not_configured" ? 503 : 502, headers: noStore });
  }
  return Response.json({ error: "provider_request_failed" }, { status: 502, headers: noStore });
}

export async function GET(request: Request): Promise<Response> {
  const context = await requireAdminApi();
  if (context instanceof Response) return context;
  const url = new URL(request.url);
  const batchId = url.searchParams.get("batch");
  if (batchId) {
    const { data: batch, error: batchError } = await context.supabase
      .from("payout_disbursements").select("id,batch_reference,rail,status")
      .eq("id", batchId).single();
    if (batchError || !batch) return Response.json({ error: "batch_not_found" }, { status: 404, headers: noStore });
    if (!["nedbank_eft_batch", "discovery_eft_batch"].includes(batch.rail)) {
      return Response.json({ error: "csv_export_not_available_for_provider_batch" }, { status: 409, headers: noStore });
    }
    const { data: items, error: itemError } = await context.supabase
      .from("payout_disbursement_items")
      .select("recipient_type,recipient_id,recipient_name,bank_snapshot,order_id,booking_id,net_minor")
      .eq("disbursement_id", batchId).order("recipient_name");
    if (itemError || !items) return Response.json({ error: "batch_export_unavailable" }, { status: 503, headers: noStore });
    const orderIds = [...new Set(items.map((item) => item.order_id).filter((id): id is string => Boolean(id)))];
    const cancelledOrderIds = new Set<string>();
    if (orderIds.length > 0) {
      const { data: cancelledOrders, error: cancelledError } = await context.supabase.from("orders")
        .select("id").in("id", orderIds).eq("status", "cancelled");
      if (cancelledError) return Response.json({ error: "batch_export_unavailable" }, { status: 503, headers: noStore });
      for (const order of cancelledOrders ?? []) cancelledOrderIds.add(order.id);
    }
    const eligibleItems = excludeCancelledOrderPayouts(items, cancelledOrderIds);
    if (eligibleItems.length === 0) return Response.json({ error: "batch_has_no_payable_items" }, { status: 409, headers: noStore });
    const instructions: DiscoveryEftInstruction[] = eligibleItems.map((item) => ({
      recipientType: item.recipient_type,
      recipientName: item.recipient_name,
      bankSnapshot: item.bank_snapshot && typeof item.bank_snapshot === "object"
        ? item.bank_snapshot as Record<string, unknown> : {},
      orderId: item.order_id,
      bookingId: item.booking_id,
      netMinor: Number(item.net_minor),
    }));
    if (batch.rail === "nedbank_eft_batch") {
      let nedbankContents: string;
      try {
        const nedbankItems: NedbankBulkPaymentInstruction[] = eligibleItems.map((item) => {
          const bankSnapshot = item.bank_snapshot && typeof item.bank_snapshot === "object"
            ? item.bank_snapshot as Record<string, unknown> : {};
          if (typeof bankSnapshot.email !== "string") throw new Error("recipient_email_required");
          const rawBranchCode = String(bankSnapshot.branchCode ?? lookupSouthAfricanBranchCode(bankSnapshot.bankName));
          return {
            accountNumber: String(bankSnapshot.accountNumber ?? ""),
            accountHolderName: String(bankSnapshot.accountHolder ?? item.recipient_name),
            branchCode: /^\d{1,6}$/.test(rawBranchCode) ? rawBranchCode.padStart(6, "0") : rawBranchCode,
            amountMinor: Number(item.net_minor),
            statementDescription: `GetItNow Payout ${batch.batch_reference.slice(-16)}`,
            email: bankSnapshot.email,
          };
        });
        nedbankContents = createNedbankBulkPaymentsCsv(nedbankItems);
      }
      catch (error) {
        if (error instanceof Error && error.message === "recipient_email_required") {
          return Response.json({ error: "recipient_email_required" }, { status: 409, headers: noStore });
        }
        return Response.json({ error: "batch_export_invalid" }, { status: 503, headers: noStore });
      }
      return new Response(nedbankContents, {
        headers: {
          ...noStore,
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": `attachment; filename="${batch.batch_reference}-Nedbank-EFT.csv"`,
        },
      });
    }
    let contents: string;
    try {
      contents = createDiscoveryEftBatchCsv(batch.batch_reference, instructions);
    } catch {
      return Response.json({ error: "batch_export_invalid" }, { status: 503, headers: noStore });
    }
    return new Response(contents, {
      headers: {
        ...noStore,
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${batch.batch_reference}.csv"`,
      },
    });
  }
  const requestedPage = Number(url.searchParams.get("batches_page") ?? "0");
  if (!Number.isSafeInteger(requestedPage) || requestedPage < 0 || requestedPage > 1_000_000) {
    return Response.json({ error: "invalid_batch_page" }, { status: 400, headers: noStore });
  }
  const [disbursements, vendorRequests, driverRequests, audit] = await Promise.all([
    context.supabase.from("payout_disbursements")
      .select("id,batch_reference,recipient_type,gross_requested_minor,processing_fee_minor,net_disbursed_minor,rail,status,bank_reference,created_at,settled_at")
      .order("created_at", { ascending: false })
      .range(requestedPage * 100, requestedPage * 100 + 100),
    context.supabase.from("vendor_payout_requests")
      .select("id,vendor_id,payout_speed,gross_requested_minor,processing_fee_minor,net_disbursed_minor,status,bank_snapshot,created_at")
      .eq("status", "requested").order("created_at").limit(200),
    context.supabase.from("driver_payout_requests")
      .select("id,driver_id,payout_speed,gross_requested_minor,processing_fee_minor,net_disbursed_minor,status,bank_snapshot,created_at")
      .eq("status", "requested").order("created_at").limit(200),
    context.supabase.from("admin_audit_logs")
      .select("id,actor_user_id,action,target_type,target_id,metadata,created_at")
      .order("created_at", { ascending: false }).limit(100),
  ]);
  if (disbursements.error || vendorRequests.error || driverRequests.error || audit.error) {
    return Response.json({ error: "transfers_unavailable" }, { status: 503, headers: noStore });
  }
  return Response.json({
    disbursements: (disbursements.data ?? []).slice(0, 100),
    hasMoreDisbursements: (disbursements.data ?? []).length > 100,
    disbursementPage: requestedPage,
    vendorRequests: vendorRequests.data ?? [],
    driverRequests: driverRequests.data ?? [],
    audit: audit.data ?? [],
  }, { headers: noStore });
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore }); }
  const parsed = postSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_disbursement_batch" }, { status: 400, headers: noStore });
  const context = await requireAdminApi();
  if (context instanceof Response) return context;
  if ("action" in parsed.data) {
    const { data, error } = await context.supabase.rpc("create_admin_pending_payout_batches", {
      p_recipient_type: parsed.data.recipientType,
      p_rail: parsed.data.rail,
      p_max_batches: 10,
    });
    if (error) {
      const code = error.message.match(/(master_admin_required|invalid_disbursement_batch|invalid_disbursement_item|recipient_email_required|payout_request_not_payable|fulfillment_already_disbursed|disbursement_exceeds_earned_balance)/)?.[1];
      return Response.json({ error: code ?? "pending_payout_batches_failed" }, {
        status: code ? 409 : 503,
        headers: noStore,
      });
    }
    if (typeof data !== "object" || data === null
      || !("batches" in data) || !Array.isArray(data.batches)
      || !("more_pending" in data) || typeof data.more_pending !== "boolean") {
      return Response.json({ error: "pending_payout_batches_invalid_response" }, { status: 503, headers: noStore });
    }
    return Response.json(data, { status: 201, headers: noStore });
  }
  const rail = parsed.data.rail;
  const gateway = createPayoutGatewayAdapter(process.env);
  if (rail !== "discovery_eft_batch" && rail !== "nedbank_eft_batch") {
    const missing = gateway.missingEnvironment(rail);
    if (missing.length) {
      return Response.json({ error: "provider_not_configured", missing_environment: missing }, { status: 503, headers: noStore });
    }
    if (rail === "ozow_payout") {
      const notifyUrl = process.env.OZOW_PAYOUT_NOTIFY_URL?.trim() ?? "";
      try {
        if (new URL(notifyUrl).protocol !== "https:") throw new Error("invalid_notify_url");
      } catch {
        return Response.json({ error: "provider_not_configured", missing_environment: ["OZOW_PAYOUT_NOTIFY_URL (HTTPS URL required)"] }, { status: 503, headers: noStore });
      }
    }
  }
  const items = parsed.data.items.map((item) => ({
    recipient_type: item.recipientType,
    recipient_id: item.recipientId,
    net_minor: item.netMinor,
    ...(item.orderId ? { order_id: item.orderId } : {}),
    ...(item.bookingId ? { booking_id: item.bookingId } : {}),
    ...(item.vendorPayoutRequestId ? { vendor_payout_request_id: item.vendorPayoutRequestId } : {}),
    ...(item.driverPayoutRequestId ? { driver_payout_request_id: item.driverPayoutRequestId } : {}),
  }));
  const { data, error } = await context.supabase.rpc("create_admin_disbursement_batch", {
    p_items: items,
    p_rail: rail,
  });
  if (error) {
    const code = error.message.match(/(master_admin_required|invalid_disbursement_batch|invalid_disbursement_item|recipient_email_required|payout_request_not_payable|order_payout_checks_failed|booking_payout_checks_failed|fulfillment_already_disbursed|disbursement_exceeds_earned_balance|payout_on_hold)/)?.[1];
    return Response.json({ error: code ?? "disbursement_batch_failed" }, { status: code ? 409 : 503, headers: noStore });
  }
  if (rail === "discovery_eft_batch" || rail === "nedbank_eft_batch") {
    return Response.json({ disbursement: data }, { status: 201, headers: noStore });
  }

  const batchId = typeof data === "object" && data !== null && "id" in data && typeof data.id === "string"
    ? data.id : "";
  if (!batchId) return Response.json({ error: "disbursement_batch_failed" }, { status: 503, headers: noStore });
  const { data: batchItems, error: batchItemsError } = await context.supabase
    .from("payout_disbursement_items")
    .select("id,recipient_type,recipient_id,recipient_name,bank_snapshot,order_id,booking_id,net_minor,vendor_payout_request_id,driver_payout_request_id")
    .eq("disbursement_id", batchId)
    .order("id");
  if (batchItemsError || !batchItems) {
    return Response.json({ error: "provider_submission_requires_reconciliation", disbursement_id: batchId }, { status: 503, headers: noStore });
  }
  const submitted: Array<{ itemId: string; providerTxId: string; status: PayoutStatus }> = [];
  let submissionError: unknown = null;
  for (const item of batchItems) {
    let payoutSpeed: DiscoveryEftInstruction["payoutSpeed"];
    if (item.vendor_payout_request_id) {
      const { data: payoutRequest, error: payoutRequestError } = await context.supabase
        .from("vendor_payout_requests").select("payout_speed").eq("id", item.vendor_payout_request_id).single();
      if (payoutRequestError || !payoutRequest) {
        submissionError = new Error("payout_request_unavailable");
        break;
      }
      payoutSpeed = payoutRequest.payout_speed === "nedbank_eft_batch"
        || payoutRequest.payout_speed === "interbank_eft_batch"
        || payoutRequest.payout_speed === "instant_payshap_rtc"
        || payoutRequest.payout_speed === "instant_ozow_stitch"
        || payoutRequest.payout_speed === "restock_float_credit"
        ? payoutRequest.payout_speed : "nedbank_eft_batch";
    } else if (item.driver_payout_request_id) {
      const { data: payoutRequest, error: payoutRequestError } = await context.supabase
        .from("driver_payout_requests").select("payout_speed").eq("id", item.driver_payout_request_id).single();
      if (payoutRequestError || !payoutRequest) {
        submissionError = new Error("payout_request_unavailable");
        break;
      }
      payoutSpeed = payoutRequest.payout_speed === "nedbank_eft_batch"
        || payoutRequest.payout_speed === "interbank_eft_batch"
        || payoutRequest.payout_speed === "instant_payshap_rtc"
        || payoutRequest.payout_speed === "instant_ozow_stitch"
        || payoutRequest.payout_speed === "restock_float_credit"
        ? payoutRequest.payout_speed : "nedbank_eft_batch";
    }
    const bankSnapshot = item.bank_snapshot && typeof item.bank_snapshot === "object"
      ? item.bank_snapshot as Record<string, unknown> : {};
    if (rail === "stitch_payout") {
      const { data: contact, error: contactError } = await context.supabase.rpc("admin_payout_recipient_contact", {
        p_recipient_type: item.recipient_type,
        p_recipient_id: item.recipient_id,
      });
      if (contactError || !contact || typeof contact !== "object") {
        submissionError = new Error("payout_recipient_contact_unavailable");
        break;
      }
      Object.assign(bankSnapshot, contact);
    }
    try {
      const result = await gateway.submit(rail as PayoutRail, {
        itemId: item.id,
        disbursementId: batchId,
        recipientId: item.recipient_id,
        recipientType: item.recipient_type,
        recipientName: item.recipient_name,
        bankSnapshot,
        orderId: item.order_id,
        bookingId: item.booking_id,
        netMinor: Number(item.net_minor),
        payoutSpeed: payoutSpeed ?? "nedbank_eft_batch",
      });
      submitted.push({ itemId: item.id, providerTxId: result.providerTxId, status: result.status });
    } catch (reason) {
      submissionError = reason;
      break;
    }
  }
  const initialStatus = submissionError && submitted.length === 0 ? "processing" : combinedStatus(submitted);
  const encodedProviderIds = submitted.length ? JSON.stringify(submitted) : null;
  const { error: saveStateError } = await context.supabase.rpc("record_disbursement_provider_state", {
    p_disbursement_id: batchId,
    p_provider_tx_id: encodedProviderIds,
    p_status: initialStatus,
    p_action: "submit",
  });
  if (saveStateError) {
    return Response.json({ error: "provider_submission_requires_reconciliation", disbursement_id: batchId }, { status: 503, headers: noStore });
  }
  if (submissionError) {
    return Response.json({
      error: "provider_submission_incomplete",
      disbursement_id: batchId,
      submitted_items: submitted.length,
      ...(submissionError instanceof PayoutGatewayError && submissionError.missingEnvironment.length
        ? { missing_environment: submissionError.missingEnvironment } : {}),
    }, { status: 502, headers: noStore });
  }
  return Response.json({
    disbursement: data,
    provider_tx_ids: submitted.map(({ itemId, providerTxId, status }) => ({ item_id: itemId, provider_tx_id: providerTxId, status })),
  }, { status: 201, headers: noStore });
}

export async function PATCH(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "invalid_body" }, { status: 400, headers: noStore }); }
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "invalid_settlement" }, { status: 400, headers: noStore });
  const context = await requireAdminApi();
  if (context instanceof Response) return context;
  if ("action" in parsed.data) {
    const { data: disbursement, error: disbursementError } = await context.supabase
      .from("payout_disbursements")
      .select("id,rail,status,provider_tx_id")
      .eq("id", parsed.data.id)
      .single();
    if (disbursementError || !disbursement) return Response.json({ error: "disbursement_not_found" }, { status: 404, headers: noStore });
    if (disbursement.rail === "discovery_eft_batch" || disbursement.rail === "nedbank_eft_batch") {
      return Response.json({ error: "provider_status_not_available_for_discovery_batch" }, { status: 409, headers: noStore });
    }
    if (disbursement.status === "completed" || disbursement.status === "failed") {
      return Response.json({ status: disbursement.status }, { headers: noStore });
    }
    const savedItems = providerItems(disbursement.provider_tx_id);
    if (!savedItems?.length) {
      return Response.json({ error: "provider_reference_unavailable_manual_reconciliation_required" }, { status: 409, headers: noStore });
    }
    const gateway = createPayoutGatewayAdapter(process.env);
    const refreshed: Array<{ itemId: string; providerTxId: string; status: PayoutStatus }> = [];
    try {
      for (const item of savedItems) {
        if (item.status === "completed" || item.status === "failed") {
          refreshed.push(item);
        } else {
          const result = await gateway.status(disbursement.rail as PayoutRail, item.providerTxId);
          refreshed.push({ ...item, status: result.status });
        }
      }
    } catch (reason) {
      return payoutErrorResponse(reason);
    }
    const status = combinedStatus(refreshed);
    const { data, error } = await context.supabase.rpc("record_disbursement_provider_state", {
      p_disbursement_id: disbursement.id,
      p_provider_tx_id: JSON.stringify(refreshed),
      p_status: status,
      p_action: "status_check",
    });
    if (error) return Response.json({ error: "provider_status_persist_failed" }, { status: 503, headers: noStore });
    return Response.json({ status: data, provider_tx_ids: refreshed }, { headers: noStore });
  }
  const { data, error } = await context.supabase.rpc("confirm_disbursement_settled", {
    p_disbursement_id: parsed.data.id,
    p_provider_tx_id: parsed.data.providerTxId ?? null,
    p_bank_reference: parsed.data.bankReference,
  });
  if (error) {
    const code = error.message.match(/(master_admin_required|disbursement_not_found|settlement_conflict|disbursement_not_settleable|invalid_settlement_reference)/)?.[1];
    return Response.json({ error: code ?? "settlement_failed" }, { status: code ? 409 : 503, headers: noStore });
  }
  return Response.json({ settlement: data }, { headers: noStore });
}

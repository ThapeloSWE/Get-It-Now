"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { BrandLogo } from "../BrandLogo";
import { OrderChatDrawer } from "../chat/OrderChatDrawer";
import { KycReviewPanel } from "./KycReviewPanel";
import { CorridorReviewPanel } from "./CorridorReviewPanel";
import { CouponManagementPanel } from "./CouponManagementPanel";
import { useLocale } from "../LocaleProvider";

type CountRow = { label: string; count: number };
type Dashboard = {
  platformMode: "PRODUCTION_LIVE" | "MAINTENANCE_LOCK";
  counts: { total: number; byRole: CountRow[]; byDistrict: CountRow[] };
  metrics: { activeVendors: number; paidOrders: number; gmvMinor: number };
};
type AdminOverview = {
  platform_mode: string;
  vendors_pending: number;
  vendors_active: number;
  drivers_pending: number;
  drivers_online: number;
  orders_in_escrow: number;
  open_disputes: number;
  queued_transfers: number;
};
type TransferRequest = {
  id: string;
  recipientId: string;
  recipientType: "vendor" | "driver";
  gross: number;
  fee: number;
  net: number;
  bankSnapshot: Record<string, unknown>;
};
type Disbursement = {
  id: string;
  batch_reference: string;
  rail: string;
  status: string;
  net_disbursed_minor: number;
  created_at: string;
};
type AdminRecord = Record<string, unknown>;
type AdminQueues = {
  vendors: AdminRecord;
  drivers: AdminRecord;
  escrow: AdminRecord;
  disputes: AdminRecord;
};
type AdminAuditEntry = { id: string; action: string; target_type: string; target_id: string | null; created_at: string };
const adminTabs = [
  "Overview & Launch",
  "Vendors & Services",
  "Drivers & SOS",
  "Payments & Escrow",
  "Chat, Disputes & POPIA",
  "Coupons & Promotions",
  "Audit & Security",
] as const;
type AdminTab = typeof adminTabs[number];

function isCountRows(value: unknown): value is CountRow[] {
  return Array.isArray(value) && value.every((row) =>
    typeof row === "object" && row !== null
    && "label" in row && typeof row.label === "string"
    && "count" in row && typeof row.count === "number" && Number.isSafeInteger(row.count) && row.count >= 0,
  );
}

function parseDashboard(value: unknown): Dashboard | null {
  if (typeof value !== "object" || value === null
    || !("platformMode" in value) || (value.platformMode !== "PRODUCTION_LIVE" && value.platformMode !== "MAINTENANCE_LOCK")
    || !("counts" in value) || typeof value.counts !== "object" || value.counts === null) return null;
  const counts = value.counts;
  if (!("metrics" in value) || typeof value.metrics !== "object" || value.metrics === null) return null;
  const metrics = value.metrics;
  if (!("total" in counts) || typeof counts.total !== "number" || !Number.isSafeInteger(counts.total) || counts.total < 0
    || !("byRole" in counts) || !isCountRows(counts.byRole)
    || !("byDistrict" in counts) || !isCountRows(counts.byDistrict)
    || !("activeVendors" in metrics) || typeof metrics.activeVendors !== "number" || !Number.isSafeInteger(metrics.activeVendors) || metrics.activeVendors < 0
    || !("paidOrders" in metrics) || typeof metrics.paidOrders !== "number" || !Number.isSafeInteger(metrics.paidOrders) || metrics.paidOrders < 0
    || !("gmvMinor" in metrics) || typeof metrics.gmvMinor !== "number" || !Number.isSafeInteger(metrics.gmvMinor) || metrics.gmvMinor < 0) return null;
  return {
    platformMode: value.platformMode,
    counts: { total: counts.total, byRole: counts.byRole, byDistrict: counts.byDistrict },
    metrics: { activeVendors: metrics.activeVendors, paidOrders: metrics.paidOrders, gmvMinor: metrics.gmvMinor },
  };
}

function apiError(status: number): string {
  if (status === 401) return "Your session has expired. Sign in again to continue.";
  if (status === 403) return "Master admin access with verified MFA is required.";
  return "The admin service is unavailable. Try again shortly.";
}

function asRecord(value: unknown): AdminRecord | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as AdminRecord : null;
}

function asRows(value: unknown): AdminRecord[] {
  return Array.isArray(value) ? value.map(asRecord).filter((row): row is AdminRecord => row !== null) : [];
}

function display(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value) : "—";
}

function ManualWalletCredit({ onSubmit }: { onSubmit: (payload: AdminRecord) => void }) {
  const [userId, setUserId] = useState("");
  const [amount, setAmount] = useState("");
  const [entryType, setEntryType] = useState<"credit_refund" | "credit_referral">("credit_refund");
  const [reference, setReference] = useState("");
  const [description, setDescription] = useState("");
  return <form className="admin-control-grid" onSubmit={(event) => {
    event.preventDefault();
    const parsedAmount = Number(amount);
    if (!Number.isSafeInteger(parsedAmount) || parsedAmount <= 0 || !userId.trim() || !reference.trim() || !description.trim()) return;
    onSubmit({
      action: "manual_wallet_credit",
      user_id: userId.trim(),
      amount_minor: parsedAmount,
      entry_type: entryType,
      reference: reference.trim(),
      description: description.trim(),
    });
  }}>
    <h3>Manual wallet / referral credit</h3>
    <label>User ID<input required value={userId} onChange={(event) => setUserId(event.target.value)} /></label>
    <label>Amount (ZAR cents)<input required inputMode="numeric" value={amount} onChange={(event) => setAmount(event.target.value)} /></label>
    <label>Credit type<select value={entryType} onChange={(event) => setEntryType(event.target.value as typeof entryType)}>
      <option value="credit_refund">Refund / adjustment</option><option value="credit_referral">Referral reward</option>
    </select></label>
    <label>Idempotency reference<input required value={reference} onChange={(event) => setReference(event.target.value)} /></label>
    <label>Description<input required value={description} onChange={(event) => setDescription(event.target.value)} /></label>
    <button type="submit">Apply wallet credit</button>
  </form>;
}

export function AdminDashboard() {
  const { t } = useLocale();
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [vendorRequests, setVendorRequests] = useState<TransferRequest[]>([]);
  const [driverRequests, setDriverRequests] = useState<TransferRequest[]>([]);
  const [disbursements, setDisbursements] = useState<Disbursement[]>([]);
  const [auditLogs, setAuditLogs] = useState<AdminAuditEntry[]>([]);
  const [queues, setQueues] = useState<AdminQueues | null>(null);
  const [controls, setControls] = useState<AdminRecord | null>(null);
  const [securitySummary, setSecuritySummary] = useState<AdminRecord | null>(null);
  const [zonesDraft, setZonesDraft] = useState("[]");
  const [surgeDraft, setSurgeDraft] = useState("{}");
  const [checkoutFeesDraft, setCheckoutFeesDraft] = useState("{}");
  const [payoutFeesDraft, setPayoutFeesDraft] = useState("{}");
  const [emergencyDraft, setEmergencyDraft] = useState("");
  const [amountDrafts, setAmountDrafts] = useState<Record<string, string>>({});
  const [commissionDrafts, setCommissionDrafts] = useState<Record<string, string>>({});
  const [dispatchDrafts, setDispatchDrafts] = useState<Record<string, string>>({});
  const [exportJson, setExportJson] = useState("");
  const [exportUserId, setExportUserId] = useState("");
  const [selectedRequests, setSelectedRequests] = useState<string[]>([]);
  const [settlementRefs, setSettlementRefs] = useState<Record<string, string>>({});
  const [payoutRail, setPayoutRail] = useState<"nedbank_eft_batch" | "discovery_eft_batch" | "ozow_payout" | "stitch_payout">("nedbank_eft_batch");
  const [bulkRecipientType, setBulkRecipientType] = useState<"vendor" | "driver">("vendor");
  const [batchProgress, setBatchProgress] = useState("");
  const [batchingAll, setBatchingAll] = useState(false);
  const [disbursementPage, setDisbursementPage] = useState(0);
  const [hasMoreDisbursements, setHasMoreDisbursements] = useState(false);
  const [loadingOlderBatches, setLoadingOlderBatches] = useState(false);
  const [activeTab, setActiveTab] = useState<AdminTab>(adminTabs[0]);
  const [chatOrderId, setChatOrderId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const selectedRecipientType = [...vendorRequests, ...driverRequests]
    .find((request) => selectedRequests.includes(request.id))?.recipientType;

  function parseRequest(value: unknown, recipientType: "vendor" | "driver"): TransferRequest | null {
    if (!value || typeof value !== "object") return null;
    const row = value as Record<string, unknown>;
    const recipientId = recipientType === "vendor" ? row.vendor_id : row.driver_id;
    if (typeof row.id !== "string" || typeof recipientId !== "string"
      || !Number.isSafeInteger(row.gross_requested_minor)
      || !Number.isSafeInteger(row.processing_fee_minor)
      || !Number.isSafeInteger(row.net_disbursed_minor)
      || !row.bank_snapshot || typeof row.bank_snapshot !== "object") return null;
    return {
      id: row.id,
      recipientId,
      recipientType,
      gross: row.gross_requested_minor as number,
      fee: row.processing_fee_minor as number,
      net: row.net_disbursed_minor as number,
      bankSnapshot: row.bank_snapshot as Record<string, unknown>,
    };
  }

  const loadDashboard = useCallback(async (signal?: AbortSignal) => {
    setError("");
    try {
      const [response, overviewResponse, transfersResponse, vendorResponse, driverResponse, escrowResponse, disputesResponse, auditResponse] = await Promise.all([
        fetch("/api/admin/platform-mode", { cache: "no-store", ...(signal ? { signal } : {}) }),
        fetch("/api/admin/overview", { cache: "no-store", ...(signal ? { signal } : {}) }),
        fetch("/api/admin/transfers", { cache: "no-store", ...(signal ? { signal } : {}) }),
        fetch("/api/admin/vendors", { cache: "no-store", ...(signal ? { signal } : {}) }),
        fetch("/api/admin/drivers", { cache: "no-store", ...(signal ? { signal } : {}) }),
        fetch("/api/admin/escrow", { cache: "no-store", ...(signal ? { signal } : {}) }),
        fetch("/api/admin/disputes", { cache: "no-store", ...(signal ? { signal } : {}) }),
        fetch("/api/admin/audit", { cache: "no-store", ...(signal ? { signal } : {}) }),
      ]);
      if (!response.ok) {
        setError(apiError(response.status));
        return;
      }
      const data: unknown = await response.json();
      const parsed = parseDashboard(data);
      if (!parsed) {
        setError("The admin service returned an unexpected response.");
        return;
      }
      setDashboard(parsed);
      if (!overviewResponse.ok || !transfersResponse.ok || !vendorResponse.ok || !driverResponse.ok
        || !escrowResponse.ok || !disputesResponse.ok || !auditResponse.ok) {
        setError("Some control-center data could not be loaded.");
        return;
      }
      const overviewBody: unknown = await overviewResponse.json();
      const transfersBody: unknown = await transfersResponse.json();
      const vendorBody: unknown = await vendorResponse.json();
      const driverBody: unknown = await driverResponse.json();
      const escrowBody: unknown = await escrowResponse.json();
      const disputesBody: unknown = await disputesResponse.json();
      const auditBody: unknown = await auditResponse.json();
      if (!overviewBody || typeof overviewBody !== "object" || !("overview" in overviewBody)
        || !overviewBody.overview || typeof overviewBody.overview !== "object"
        || !transfersBody || typeof transfersBody !== "object"
        || !("controls" in overviewBody) || !asRecord(overviewBody.controls)
        || !asRecord(vendorBody) || !asRecord(driverBody) || !asRecord(escrowBody)
        || !asRecord(disputesBody) || !asRecord(auditBody)) {
        setError("The control-center returned an unexpected response.");
        return;
      }
      const rawOverview = overviewBody.overview as Record<string, unknown>;
      const numericKeys = ["vendors_pending", "vendors_active", "drivers_pending", "drivers_online", "orders_in_escrow", "open_disputes", "queued_transfers"] as const;
      if (typeof rawOverview.platform_mode !== "string"
        || numericKeys.some((key) => !Number.isSafeInteger(rawOverview[key]) || Number(rawOverview[key]) < 0)) {
        setError("The control-center overview is invalid.");
        return;
      }
      setOverview(rawOverview as unknown as AdminOverview);
      const systemControls = asRecord(overviewBody.controls);
      if (systemControls) {
        setControls(systemControls);
        setZonesDraft(JSON.stringify(systemControls.active_zones ?? [], null, 2));
        setSurgeDraft(JSON.stringify(systemControls.surge_caps ?? {}, null, 2));
        setCheckoutFeesDraft(JSON.stringify(systemControls.checkout_fee_rules ?? {}, null, 2));
        setPayoutFeesDraft(JSON.stringify(systemControls.payout_fee_schedule ?? {}, null, 2));
        const banner = asRecord(systemControls.emergency_banner);
        setEmergencyDraft(typeof banner?.message === "string" ? banner.message : "");
      }
      const vendorQueue = asRecord(vendorBody);
      const driverQueue = asRecord(driverBody);
      const escrowQueue = asRecord(escrowBody);
      const disputeQueue = asRecord(disputesBody);
      setQueues({
        vendors: asRecord(vendorQueue?.queue) ?? {},
        drivers: asRecord(driverQueue?.queue) ?? {},
        escrow: asRecord(escrowQueue?.queue) ?? {},
        disputes: asRecord(disputeQueue?.queue) ?? {},
      });
      const transferData = transfersBody as Record<string, unknown>;
      if (!Array.isArray(transferData.vendorRequests) || !Array.isArray(transferData.driverRequests)
        || !Array.isArray(transferData.disbursements) || !Array.isArray(transferData.audit)
        || typeof transferData.hasMoreDisbursements !== "boolean"
        || !Number.isSafeInteger(transferData.disbursementPage)) {
        setError("The transfer queue is invalid.");
        return;
      }
      const vendors = transferData.vendorRequests.map((row) => parseRequest(row, "vendor"));
      const drivers = transferData.driverRequests.map((row) => parseRequest(row, "driver"));
      if (vendors.some((row) => row === null) || drivers.some((row) => row === null)) {
        setError("A payout request has an invalid shape.");
        return;
      }
      setVendorRequests(vendors.filter((row): row is TransferRequest => row !== null));
      setDriverRequests(drivers.filter((row): row is TransferRequest => row !== null));
      setDisbursements(transferData.disbursements as Disbursement[]);
      setDisbursementPage(transferData.disbursementPage as number);
      setHasMoreDisbursements(transferData.hasMoreDisbursements);
      const auditData = asRecord(auditBody);
      setSecuritySummary(asRecord(auditData?.security));
      setAuditLogs(asRows(auditData?.logs).filter((row): row is AdminAuditEntry =>
        typeof row.id === "string" && typeof row.action === "string"
        && typeof row.target_type === "string" && typeof row.created_at === "string",
      ));
    } catch (reason) {
      if (reason instanceof Error && reason.name === "AbortError") return;
      setError("Could not connect to the admin service. Check your connection and retry.");
    } finally {
      setLoading(false);
    }
  }, []);

  async function mutateAdmin(endpoint: string, method: "PATCH" | "POST", body: AdminRecord) {
    setError("");
    try {
      const response = await fetch(endpoint, {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const result: unknown = await response.json();
      const resultRecord = asRecord(result);
      if (!response.ok) throw new Error(typeof resultRecord?.error === "string" ? resultRecord.error : "The admin action failed.");
      await loadDashboard();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The admin action failed.");
    }
  }

  async function saveJsonControl(action: string, key: string, draft: string) {
    let value: unknown;
    try {
      value = JSON.parse(draft);
    } catch {
      setError("Enter valid JSON before saving this control.");
      return;
    }
    await mutateAdmin("/api/admin/overview", "PATCH", { action, [key]: value });
  }

  async function exportUserData(userId: string) {
    if (!userId.trim()) {
      setError("Enter a valid user ID to export.");
      return;
    }
    setError("");
    try {
      const response = await fetch(`/api/admin/disputes?export_user=${encodeURIComponent(userId.trim())}`, { cache: "no-store" });
      const result: unknown = await response.json();
      if (!response.ok) {
        const resultRecord = asRecord(result);
        throw new Error(typeof resultRecord?.error === "string" ? resultRecord.error : "POPIA export failed.");
      }
      setExportJson(JSON.stringify(result, null, 2));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "POPIA export failed.");
    }
  }

  function numberDraft(value: string): number | null {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }

  async function createBatch() {
    setError("");
    const allRequests = [...vendorRequests, ...driverRequests].filter((request) => selectedRequests.includes(request.id));
    if (allRequests.length === 0) {
      setError("Select at least one requested payout.");
      return;
    }
    const items = allRequests.map((request) => ({
      recipientType: request.recipientType,
      recipientId: request.recipientId,
      netMinor: request.net,
      ...(request.recipientType === "vendor"
        ? { vendorPayoutRequestId: request.id }
        : { driverPayoutRequestId: request.id }),
    }));
    try {
      const response = await fetch("/api/admin/transfers", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ rail: payoutRail, items }),
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "The payout batch could not be created.");
      setSelectedRequests([]);
      await loadDashboard();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The payout batch could not be created.");
    }
  }

  async function createAllPendingBatches() {
    if (payoutRail !== "nedbank_eft_batch" && payoutRail !== "discovery_eft_batch") {
      setError("Bulk batch creation is available only for bank CSV payout rails.");
      return;
    }
    const rail = payoutRail;
    const recipientType = bulkRecipientType;
    if (!window.confirm(
      `Create separate batches of up to 2,000 ${recipientType} payout requests on ${rail === "nedbank_eft_batch" ? "Nedbank" : "Discovery"}? Requests already in a batch will be skipped.`,
    )) return;

    setError("");
    setBatchProgress("Starting payout batch creation…");
    setBatchingAll(true);
    let createdBatchCount = 0;
    try {
      let morePending = true;
      while (morePending) {
        const response = await fetch("/api/admin/transfers", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "create_pending_batches", recipientType, rail }),
        });
        const result: unknown = await response.json();
        const record = asRecord(result);
        if (!response.ok) {
          throw new Error(typeof record?.error === "string" ? record.error : "Payout batches could not be created.");
        }
        if (!record || !Array.isArray(record.batches) || typeof record.more_pending !== "boolean") {
          throw new Error("The payout batch service returned an invalid response.");
        }
        if (record.batches.length === 0 && record.more_pending) {
          throw new Error("Pending requests are locked by another batch operation. Retry to continue.");
        }
        createdBatchCount += record.batches.length;
        morePending = record.more_pending;
        setBatchProgress(`Created ${createdBatchCount} batch${createdBatchCount === 1 ? "" : "es"}${morePending ? "; continuing…" : "."}`);
      }
      setSelectedRequests([]);
      await loadDashboard();
      if (createdBatchCount === 0) setBatchProgress(`No pending ${recipientType} payout requests.`);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "Payout batches could not be created.";
      setError(message);
      if (createdBatchCount > 0) {
        setBatchProgress(`Created ${createdBatchCount} batch${createdBatchCount === 1 ? "" : "es"}. Retry to continue with remaining requests.`);
        await loadDashboard();
        setError(message);
      } else {
        setBatchProgress("");
      }
    } finally {
      setBatchingAll(false);
    }
  }

  async function loadOlderDisbursements() {
    if (!hasMoreDisbursements || loadingOlderBatches) return;
    setLoadingOlderBatches(true);
    setError("");
    try {
      const nextPage = disbursementPage + 1;
      const response = await fetch(`/api/admin/transfers?batches_page=${nextPage}`, { cache: "no-store" });
      const result: unknown = await response.json();
      const record = asRecord(result);
      if (!response.ok || !record || !Array.isArray(record.disbursements)
        || typeof record.hasMoreDisbursements !== "boolean"
        || record.disbursementPage !== nextPage) {
        throw new Error(typeof record?.error === "string" ? record.error : "Older payout batches could not be loaded.");
      }
      setDisbursements((current) => [...current, ...(record.disbursements as Disbursement[])]);
      setDisbursementPage(nextPage);
      setHasMoreDisbursements(record.hasMoreDisbursements);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Older payout batches could not be loaded.");
    } finally {
      setLoadingOlderBatches(false);
    }
  }

  async function refreshProviderStatus(disbursementId: string) {
    try {
      const response = await fetch("/api/admin/transfers", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "refresh_provider", id: disbursementId }),
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Provider status could not be refreshed.");
      window.location.reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Provider status could not be refreshed.");
    }
  }

  async function confirmSettlement(disbursementId: string) {
    const bankReference = settlementRefs[disbursementId]?.trim() ?? "";
    if (!bankReference) {
      setError("Enter the bank settlement reference.");
      return;
    }
    try {
      const response = await fetch("/api/admin/transfers", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: disbursementId, bankReference }),
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Settlement confirmation failed.");
      window.location.reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Settlement confirmation failed.");
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void loadDashboard(controller.signal);
    return () => controller.abort();
  }, [loadDashboard]);

  return <main className="admin-shell">
    <header className="admin-header">
      <Link href="/" className="admin-brand" aria-label="Get It Now home"><BrandLogo /></Link>
      <span className="admin-label">CONTROL CENTER</span>
    </header>
    <div className="admin-content">
      <div className="admin-heading">
        <div><p className="admin-eyebrow">PLATFORM OPERATIONS</p><h1>Admin dashboard</h1></div>
        <Link href="/" className="admin-back">View public page</Link>
      </div>
      <nav className="admin-tabs" role="tablist" aria-label="Master admin controls">
        {adminTabs.map((tab) => <button
          key={tab}
          type="button"
          role="tab"
          aria-selected={activeTab === tab}
          onClick={() => setActiveTab(tab)}
        >{tab}</button>)}
      </nav>
      {error && <p className="admin-alert" role="alert">{error}</p>}
      {loading ? <p className="admin-loading" role="status">Loading control center…</p> : dashboard && <>
      {activeTab === "Overview & Launch" && <>
        <CorridorReviewPanel />
        <section className="admin-mode-card" aria-labelledby="platform-mode-heading">
          <div className="admin-mode-copy">
            <p className="admin-eyebrow">PLATFORM MODE</p>
            <h2 id="platform-mode-heading">{display(controls?.platform_mode)}</h2>
            <p>Maintenance mode blocks transactional activity. Mode changes are MFA-protected and audited.</p>
          </div>
          <div className="admin-control-actions">
            <button type="button" className="admin-primary-button" disabled={controls?.platform_mode === "PRODUCTION_LIVE"}
              onClick={() => void mutateAdmin("/api/admin/overview", "PATCH", { action: "set_platform_mode", mode: "PRODUCTION_LIVE" })}>
              Set production live
            </button>
            <button type="button" className="admin-secondary-button" disabled={controls?.platform_mode === "MAINTENANCE_LOCK"}
              onClick={() => void mutateAdmin("/api/admin/overview", "PATCH", { action: "set_platform_mode", mode: "MAINTENANCE_LOCK" })}>
              Emergency maintenance lock
            </button>
          </div>
        </section>
        {overview && <section className="admin-overview-metrics" aria-label="Live platform overview">
          <article className="admin-overview-metric"><span>Pending vendors</span><strong>{overview.vendors_pending.toLocaleString()}</strong></article>
          <article className="admin-overview-metric"><span>Pending drivers</span><strong>{overview.drivers_pending.toLocaleString()}</strong></article>
          <article className="admin-overview-metric"><span>Drivers online</span><strong>{overview.drivers_online.toLocaleString()}</strong></article>
          <article className="admin-overview-metric"><span>Payments in escrow</span><strong>{overview.orders_in_escrow.toLocaleString()}</strong></article>
          <article className="admin-overview-metric"><span>Open disputes</span><strong>{overview.open_disputes.toLocaleString()}</strong></article>
          <article className="admin-overview-metric"><span>Queued transfers</span><strong>{overview.queued_transfers.toLocaleString()}</strong></article>
          <article className="admin-overview-metric"><span>Active vendors</span><strong>{dashboard.metrics.activeVendors.toLocaleString()}</strong></article>
          <article className="admin-overview-metric"><span>Paid orders</span><strong>{dashboard.metrics.paidOrders.toLocaleString()}</strong></article>
          <article className="admin-overview-metric admin-overview-metric-wide"><span>Gross merchandise value</span><strong>R{(dashboard.metrics.gmvMinor / 100).toFixed(2)}</strong></article>
        </section>}
        <section className="admin-list-card admin-control-grid">
          <h2>Zone rollout and delivery rates (JSON)</h2>
          <textarea aria-label="Active zones and delivery rates" value={zonesDraft} onChange={(event) => setZonesDraft(event.target.value)} />
          <button type="button" onClick={() => void saveJsonControl("set_active_zones", "zones", zonesDraft)}>Save zones</button>
        </section>
        <section className="admin-list-card admin-control-grid">
          <h2>Surge caps (JSON)</h2>
          <textarea aria-label="Surge caps" value={surgeDraft} onChange={(event) => setSurgeDraft(event.target.value)} />
          <button type="button" onClick={() => void saveJsonControl("set_surge_caps", "surge_caps", surgeDraft)}>Save surge caps</button>
        </section>
        <section className="admin-list-card admin-control-grid">
          <h2>Checkout fees (ZAR cents, JSON)</h2>
          <textarea aria-label="Checkout fee rules" value={checkoutFeesDraft} onChange={(event) => setCheckoutFeesDraft(event.target.value)} />
          <button type="button" onClick={() => void saveJsonControl("set_checkout_fee_rules", "rules", checkoutFeesDraft)}>Save checkout fees</button>
        </section>
        <section className="admin-list-card admin-control-grid">
          <h2>Payout fees (ZAR cents, JSON)</h2>
          <textarea aria-label="Payout fee schedule" value={payoutFeesDraft} onChange={(event) => setPayoutFeesDraft(event.target.value)} />
          <button type="button" onClick={() => void saveJsonControl("set_payout_fee_schedule", "schedule", payoutFeesDraft)}>Save payout fees</button>
        </section>
        <section className="admin-list-card admin-control-grid">
          <h2>Emergency banner</h2>
          <label className="admin-count-row"><span>Banner message</span>
            <input maxLength={300} value={emergencyDraft} onChange={(event) => setEmergencyDraft(event.target.value)} />
          </label>
          <button type="button" onClick={() => void mutateAdmin("/api/admin/overview", "PATCH", {
            action: "set_emergency_banner",
            banner: { enabled: !(asRecord(controls?.emergency_banner)?.enabled === true), message: emergencyDraft },
          })}>
            {asRecord(controls?.emergency_banner)?.enabled === true ? "Disable banner" : "Publish banner"}
          </button>
        </section>
        <section className="admin-list-card">
          <h2>Featured vendor controls</h2>
          {asRows(queues?.vendors.items).map((vendor) => <div className="admin-count-row" key={display(vendor.id)}>
            <span>{display(vendor.display_name)}</span>
            <button type="button" onClick={() => void mutateAdmin("/api/admin/overview", "PATCH", {
              action: "toggle_vendor_featured", vendor_id: vendor.id, is_featured: vendor.is_featured !== true,
            })}>{vendor.is_featured === true ? "Remove featured" : "Feature vendor"}</button>
          </div>)}
        </section>
        <section className="admin-stats" aria-label="Commercial platform summary">
          <article className="admin-total-card"><span>Total early access leads</span><strong>{dashboard.counts.total.toLocaleString()}</strong></article>
          <article className="admin-list-card"><h2>By role</h2>
            {dashboard.counts.byRole.map((entry) => <div className="admin-count-row" key={entry.label}><span>{entry.label}</span><strong>{entry.count.toLocaleString()}</strong></div>)}
          </article>
          <article className="admin-list-card admin-district-card"><h2>By district / province</h2>
            {dashboard.counts.byDistrict.length
              ? dashboard.counts.byDistrict.map((entry) => <div className="admin-count-row" key={entry.label}><span>{entry.label}</span><strong>{entry.count.toLocaleString()}</strong></div>)
              : <p className="admin-empty">No district registrations yet.</p>}
          </article>
        </section>
        <p className="admin-footnote">Lead details are not shown here. This dashboard requires a master admin session with MFA (AAL2).</p>
      </>}
      {activeTab === "Vendors & Services" && <>
        <section className="admin-stats">
          <article className="admin-total-card"><span>Pending vendor applications</span><strong>{overview?.vendors_pending ?? 0}</strong></article>
          <article className="admin-total-card"><span>Active vendors</span><strong>{overview?.vendors_active ?? 0}</strong></article>
        </section>
        <KycReviewPanel />
        <section className="admin-list-card">
          <h2>Vendor approval, type, status, commission and payout controls</h2>
          {asRows(queues?.vendors.items).map((vendor) => {
            const id = display(vendor.id);
            return <article className="admin-control-row" key={id}>
              <strong>{display(vendor.display_name)}</strong>
              <span>{display(vendor.status)} · {display(vendor.vendor_type)} · {display(vendor.operational_status)}</span>
              <div className="admin-control-actions">
                <button type="button" onClick={() => void mutateAdmin("/api/admin/vendors", "PATCH", { action: "vendor_status", id, status: "active" })}>Approve</button>
                <button type="button" onClick={() => void mutateAdmin("/api/admin/vendors", "PATCH", { action: "vendor_status", id, status: "suspended" })}>Suspend</button>
                <select aria-label={`Vendor type for ${display(vendor.display_name)}`} value={display(vendor.vendor_type)}
                  onChange={(event) => void mutateAdmin("/api/admin/vendors", "PATCH", { action: "vendor_type", id, vendor_type: event.target.value })}>
                  <option value="retail">Retail</option><option value="service">Service</option><option value="hybrid">Hybrid</option>
                </select>
                <select aria-label={`Operational status for ${display(vendor.display_name)}`} value={display(vendor.operational_status)}
                  onChange={(event) => void mutateAdmin("/api/admin/vendors", "PATCH", { action: "vendor_operational_status", id, operational_status: event.target.value })}>
                  <option value="open">Open</option><option value="paused">Paused</option><option value="closed">Closed</option>
                </select>
                <button type="button" onClick={() => void mutateAdmin("/api/admin/vendors", "PATCH", {
                  action: "vendor_verified_pro", id, verified: vendor.verified_pro_badge !== true,
                })}>{vendor.verified_pro_badge === true ? "Remove Pro badge" : "Verify Pro badge"}</button>
                <label className="admin-inline-input">Commission bps
                  <input inputMode="numeric" value={commissionDrafts[id] ?? String(vendor.custom_commission_rate_bps ?? "")}
                    onChange={(event) => setCommissionDrafts((rows) => ({ ...rows, [id]: event.target.value }))} />
                </label>
                <button type="button" onClick={() => {
                  const rate = Number(commissionDrafts[id] ?? vendor.custom_commission_rate_bps);
                  if (Number.isSafeInteger(rate) && rate >= 0 && rate <= 10000) {
                    void mutateAdmin("/api/admin/vendors", "PATCH", { action: "vendor_commission", id, rate_bps: rate });
                  } else setError("Commission must be between 0 and 10000 basis points.");
                }}>Save commission</button>
                <button type="button" onClick={() => void mutateAdmin("/api/admin/vendors", "PATCH", {
                  action: "vendor_payout_hold", id, held: vendor.payout_hold !== true,
                })}>{vendor.payout_hold === true ? "Release payout hold" : "Place payout hold"}</button>
              </div>
            </article>;
          })}
        </section>
        <section className="admin-list-card">
          <h2>Catalog moderation</h2>
          {asRows(queues?.vendors.catalog_items).map((item) => <div className="admin-count-row" key={display(item.id)}>
            <span>{display(item.name)} · {display(item.moderation_status)}</span>
            <button type="button" onClick={() => void mutateAdmin("/api/admin/vendors", "PATCH", {
              action: "catalog_moderation", id: item.id, moderation_status: item.moderation_status === "hidden" ? "visible" : "hidden",
            })}>{item.moderation_status === "hidden" ? "Restore listing" : "Hide listing"}</button>
          </div>)}
        </section>
      </>}
      {activeTab === "Drivers & SOS" && <>
        <section className="admin-stats">
          <article className="admin-total-card"><span>Drivers pending verification</span><strong>{overview?.drivers_pending ?? 0}</strong></article>
          <article className="admin-total-card"><span>Verified drivers online</span><strong>{overview?.drivers_online ?? 0}</strong></article>
        </section>
        <section className="admin-list-card">
          <h2>Driver verification, suspension and payout holds</h2>
          {asRows(queues?.drivers.items).map((driver) => {
            const id = display(driver.driver_id);
            const checks = ["license_verified", "disc_verified", "thermal_bag_verified"] as const;
            return <article className="admin-control-row" key={id}>
              <strong>{display(driver.display_name)}</strong>
              <div className="admin-control-actions">
                {checks.map((check) => <label key={check} className="admin-check-control">
                  <input type="checkbox" checked={driver[check] === true} aria-label={`${check} for ${display(driver.display_name)}`}
                    onChange={(event) => void mutateAdmin("/api/admin/drivers", "PATCH", {
                      action: "driver_verification", id,
                      is_verified: event.target.checked && (check === "license_verified" ? true : driver.license_verified === true)
                        && (check === "disc_verified" ? true : driver.disc_verified === true)
                        && (check === "thermal_bag_verified" ? true : driver.thermal_bag_verified === true),
                      license_verified: check === "license_verified" ? event.target.checked : driver.license_verified === true,
                      disc_verified: check === "disc_verified" ? event.target.checked : driver.disc_verified === true,
                      thermal_bag_verified: check === "thermal_bag_verified" ? event.target.checked : driver.thermal_bag_verified === true,
                    })} />
                  <span>{check.replaceAll("_", " ")}</span>
                </label>)}
                <button type="button" onClick={() => void mutateAdmin("/api/admin/drivers", "PATCH", {
                  action: "driver_suspension", id, suspended: driver.is_suspended !== true,
                })}>{driver.is_suspended === true ? "Lift suspension" : "Suspend driver"}</button>
                <button type="button" onClick={() => void mutateAdmin("/api/admin/drivers", "PATCH", {
                  action: "driver_payout_hold", id, held: driver.payout_hold !== true,
                })}>{driver.payout_hold === true ? "Release payout hold" : "Place payout hold"}</button>
              </div>
            </article>;
          })}
        </section>
        <section className="admin-list-card">
          <h2>Driver cashout approvals</h2>
          {driverRequests.map((payout) => <div className="admin-count-row" key={payout.id}>
            <span>{payout.id} · Net R{(payout.net / 100).toFixed(2)}</span>
            <div className="admin-control-actions">
              <button type="button" onClick={() => void mutateAdmin("/api/admin/drivers", "PATCH", {
                action: "driver_payout_decision", id: payout.id, decision: "approve",
              })}>Approve</button>
              <button type="button" onClick={() => void mutateAdmin("/api/admin/drivers", "PATCH", {
                action: "driver_payout_decision", id: payout.id, decision: "reject",
              })}>Reject</button>
            </div>
          </div>)}
        </section>
        <section className="admin-list-card">
          <h2>Incident and SOS queue</h2>
          {asRows(queues?.drivers.incidents).map((incident) => <div className="admin-control-row" key={display(incident.id)}>
            <span>{display(incident.incident_type)} · {display(incident.notes)} · Driver {display(incident.driver_id)}</span>
            <div className="admin-control-actions">
              {(["resolved", "dismissed"] as const).map((resolution) => <button key={resolution} type="button"
                onClick={() => void mutateAdmin("/api/admin/drivers", "PATCH", { action: "driver_incident_resolve", id: incident.id, resolution })}>
                {resolution}
              </button>)}
            </div>
          </div>)}
        </section>
        <section className="admin-list-card">
          <h2>Active dispatch reassignment</h2>
          {asRows(queues?.drivers.active_orders).map((order) => {
            const id = display(order.id);
            return <div className="admin-count-row" key={id}>
              <span>
                Order {id} · {display(order.status)}
                {order.is_reverse_trip === true && <strong className="reverse-trip-badge">
                  {t("checkout.reverseBadge")}
                  {typeof order.collection_notes === "string" && order.collection_notes && <span>{order.collection_notes}</span>}
                </strong>}
              </span>
              <div className="admin-control-actions">
                <select aria-label={`Reassign order ${id}`} value={dispatchDrafts[id] ?? ""} onChange={(event) => setDispatchDrafts((rows) => ({ ...rows, [id]: event.target.value }))}>
                  <option value="">Select verified driver</option>
                  {asRows(queues?.drivers.items).filter((driver) => driver.is_verified === true && driver.is_suspended !== true)
                    .map((driver) => <option key={display(driver.driver_id)} value={display(driver.driver_id)}>{display(driver.display_name)}</option>)}
                </select>
                <button type="button" disabled={!dispatchDrafts[id]} onClick={() => void mutateAdmin("/api/admin/drivers", "PATCH", {
                  action: "driver_reassign_order", id, driver_id: dispatchDrafts[id],
                })}>Reassign</button>
              </div>
            </div>;
          })}
        </section>
      </>}
      {activeTab === "Payments & Escrow" && <>
        <section className="admin-stats">
          <article className="admin-total-card"><span>Payments held in escrow</span><strong>{overview?.orders_in_escrow ?? 0}</strong></article>
          <article className="admin-total-card"><span>Queued / processing transfers</span><strong>{overview?.queued_transfers ?? 0}</strong></article>
        </section>
        <section className="admin-list-card">
          <h2>Requested recipient payouts</h2>
          {[...vendorRequests, ...driverRequests].map((payout) => <label className="admin-count-row" key={payout.id}>
            <input type="checkbox" checked={selectedRequests.includes(payout.id)}
              disabled={batchingAll || Boolean(selectedRecipientType && selectedRecipientType !== payout.recipientType)}
              onChange={(event) => setSelectedRequests((rows) => event.target.checked
                ? [...rows, payout.id]
                : rows.filter((id) => id !== payout.id))} />
            <span>{payout.recipientType} · Gross R{(payout.gross / 100).toFixed(2)} − Fee R{(payout.fee / 100).toFixed(2)}</span>
            <strong>Net R{(payout.net / 100).toFixed(2)}</strong>
          </label>)}
          <label className="admin-count-row">
            <span>Payout rail</span>
            <select value={payoutRail} onChange={(event) => setPayoutRail(event.target.value as typeof payoutRail)}>
              <option value="nedbank_eft_batch">Nedbank EFT batch CSV</option>
              <option value="discovery_eft_batch">Discovery EFT batch</option>
              <option value="ozow_payout">Ozow payout</option>
              <option value="stitch_payout">Stitch payout</option>
            </select>
          </label>
          <button type="button" onClick={() => void createBatch()} disabled={batchingAll || selectedRequests.length === 0}>
            {payoutRail === "nedbank_eft_batch" ? "Create Nedbank EFT batch"
              : payoutRail === "discovery_eft_batch" ? "Create Discovery EFT batch"
              : "Initiate provider payout"}
          </button>
          <div className="admin-control-actions">
            <label>
              Create batches for all pending
              <select value={bulkRecipientType} onChange={(event) => setBulkRecipientType(event.target.value as typeof bulkRecipientType)}
                disabled={batchingAll}>
                <option value="vendor">Vendor payout requests</option>
                <option value="driver">Driver payout requests</option>
              </select>
            </label>
            <button type="button" onClick={() => void createAllPendingBatches()}
              disabled={batchingAll || (payoutRail !== "nedbank_eft_batch" && payoutRail !== "discovery_eft_batch")}>
              {batchingAll ? "Creating payout batches…" : "Create all pending in batches of up to 2,000"}
            </button>
          </div>
          {batchProgress && <p className="admin-footnote" role="status">{batchProgress}</p>}
          <p className="admin-footnote">Provider payouts are submitted only when credentials and recipient bank details are configured; missing setup is reported without simulating a transfer.</p>
        </section>
        <section className="admin-list-card">
          <h2>Disbursement batches</h2>
          {disbursements.map((batch) => <article className="admin-count-row" key={batch.id}>
            <span>{batch.batch_reference} · {batch.rail} · {batch.status} · R{(batch.net_disbursed_minor / 100).toFixed(2)}</span>
            {batch.rail === "nedbank_eft_batch"
              ? <a href={`/api/admin/transfers?batch=${encodeURIComponent(batch.id)}`}>Download Nedbank EFT CSV</a>
              : batch.rail === "discovery_eft_batch"
              ? <a href={`/api/admin/transfers?batch=${encodeURIComponent(batch.id)}`}>Download bank CSV</a>
              : null}
            {!["nedbank_eft_batch","discovery_eft_batch"].includes(batch.rail) && (batch.status === "queued" || batch.status === "processing")
              ? <button type="button" onClick={() => void refreshProviderStatus(batch.id)}>Refresh provider status</button>
              : null}
            {["nedbank_eft_batch","discovery_eft_batch"].includes(batch.rail) && (batch.status === "queued" || batch.status === "processing") ? <>
              <input aria-label={`Settlement reference for ${batch.batch_reference}`}
                value={settlementRefs[batch.id] ?? ""}
                onChange={(event) => setSettlementRefs((current) => ({ ...current, [batch.id]: event.target.value }))} />
              <button type="button" onClick={() => void confirmSettlement(batch.id)}>Confirm settlement</button>
            </> : null}
          </article>)}
          {hasMoreDisbursements && <button type="button" onClick={() => void loadOlderDisbursements()}
            disabled={loadingOlderBatches}>
            {loadingOlderBatches ? "Loading older batches…" : "Load older batches"}
          </button>}
        </section>
        <section className="admin-list-card">
          <h2>Escrow inspector and manual release</h2>
          {asRows(queues?.escrow.items).map((transaction) => {
            const id = display(transaction.id);
            return <article className="admin-control-row" key={id}>
              <span>{display(transaction.reference)} · {display(transaction.status)} · R{(Number(transaction.amount_minor ?? 0) / 100).toFixed(2)} · Order {display(transaction.order_id)}</span>
              <div className="admin-control-actions">
                {typeof transaction.order_id === "string" && <button type="button" onClick={() => void mutateAdmin("/api/admin/escrow", "POST", {
                  action: "release_completed_order", order_id: transaction.order_id,
                })}>Release verified order escrow</button>}
                {typeof transaction.booking_id === "string" && <button type="button" onClick={() => void mutateAdmin("/api/admin/escrow", "POST", {
                  action: "release_completed_booking", booking_id: transaction.booking_id,
                })}>Release verified booking escrow</button>}
                <input aria-label={`Wallet refund amount in cents for ${id}`} inputMode="numeric" placeholder="Refund cents"
                  value={amountDrafts[id] ?? ""} onChange={(event) => setAmountDrafts((rows) => ({ ...rows, [id]: event.target.value }))} />
                <button type="button" onClick={() => {
                  const amount = numberDraft(amountDrafts[id] ?? "");
                  if (amount === null) {
                    setError("Enter a positive wallet refund amount in cents.");
                    return;
                  }
                  void mutateAdmin("/api/admin/escrow", "POST", {
                    action: "refund_to_wallet",
                    transaction_id: id,
                    amount_minor: amount,
                    reference: `PAYMENT-REFUND:${id}:${crypto.randomUUID()}`,
                    description: "Approved admin refund to wallet",
                  });
                }}>Refund to wallet</button>
              </div>
            </article>;
          })}
        </section>
      </>}
      {activeTab === "Chat, Disputes & POPIA" && <>
        <section className="admin-stats">
        <article className="admin-total-card"><span>Open disputes requiring review</span><strong>{overview?.open_disputes ?? 0}</strong></article>
        </section>
        <section className="admin-list-card">
          <h2>In-app dispute transcript inspector</h2>
          <label htmlFor="admin-chat-order-id">Order ID</label>
          <input id="admin-chat-order-id" value={chatOrderId} onChange={(event) => setChatOrderId(event.target.value)} />
          {chatOrderId && <OrderChatDrawer orderId={chatOrderId} channels={["admin_dispute"]} />}
        </section>
        <section className="admin-list-card">
          <h2>Dispute adjudication and wallet refunds</h2>
          {asRows(queues?.disputes.items).map((dispute) => {
            const id = display(dispute.id);
            return <article className="admin-control-row" key={id}>
              <span>{display(dispute.issue_type)} · {display(dispute.order_id ?? dispute.booking_id)} · Buyer {display(dispute.buyer_id)}</span>
              <div className="admin-control-actions">
                <input aria-label={`Refund amount in cents for dispute ${id}`} inputMode="numeric" placeholder="Refund cents"
                  value={amountDrafts[id] ?? ""} onChange={(event) => setAmountDrafts((rows) => ({ ...rows, [id]: event.target.value }))} />
                <button type="button" onClick={() => {
                  const amount = numberDraft(amountDrafts[id] ?? "");
                  if (amount === null) {
                    setError("Enter a positive dispute refund amount in cents.");
                    return;
                  }
                  void mutateAdmin("/api/admin/disputes", "POST", { action: "refund_wallet", dispute_id: id, amount_minor: amount });
                }}>Approve wallet refund</button>
                <button type="button" onClick={() => void mutateAdmin("/api/admin/disputes", "POST", { action: "dismiss_dispute", dispute_id: id })}>Dismiss</button>
              </div>
            </article>;
          })}
        </section>
        <section className="admin-list-card">
          <h2>Review moderation and manual credits</h2>
          {asRows(queues?.disputes.reviews).map((review) => <div className="admin-control-row" key={display(review.id)}>
            <span>{display(review.review_comment)} · {display(review.moderation_status)}</span>
            <button type="button" onClick={() => void mutateAdmin("/api/admin/disputes", "POST", {
              action: "review_moderation", review_id: review.id,
              moderation_status: review.moderation_status === "hidden" ? "visible" : "hidden",
            })}>{review.moderation_status === "hidden" ? "Restore review" : "Hide review"}</button>
          </div>)}
          <ManualWalletCredit onSubmit={(payload) => void mutateAdmin("/api/payments/wallet", "POST", payload)} />
        </section>
        <section className="admin-list-card">
          <h2>POPIA export and deletion requests</h2>
          <label className="admin-inline-input">User ID to export
            <input value={exportUserId} onChange={(event) => setExportUserId(event.target.value)} />
          </label>
          <button type="button" onClick={() => void exportUserData(exportUserId)}>Generate secure export</button>
          {asRows(queues?.disputes.deletion_requests).map((request) => <div className="admin-control-row" key={display(request.id)}>
            <span>Deletion request · {display(request.user_id)} · {display(request.reason)}</span>
            <div className="admin-control-actions">
              <button type="button" onClick={() => void exportUserData(display(request.user_id))}>Export first</button>
              <button type="button" onClick={() => void mutateAdmin("/api/admin/disputes", "POST", {
                action: "popia_deletion_decision", request_id: request.id, status: "approved",
              })}>Approve deletion</button>
              <button type="button" onClick={() => void mutateAdmin("/api/admin/disputes", "POST", {
                action: "popia_deletion_decision", request_id: request.id, status: "rejected",
              })}>Reject</button>
            </div>
          </div>)}
          {exportJson && <pre className="admin-export-result">{exportJson}</pre>}
        </section>
      </>}
      {activeTab === "Coupons & Promotions" && <CouponManagementPanel />}
      {activeTab === "Audit & Security" && <>
        <section className="admin-list-card">
          <h2>Master admin access and security</h2>
          <p>Current session passed the server-side master-admin and MFA AAL2 checks.</p>
          <div className="admin-count-row"><span>Ozow payout configuration</span><strong>{asRecord(securitySummary?.gateway_readiness)?.ozow_payout === true ? "Ready" : "Missing configuration"}</strong></div>
          <div className="admin-count-row"><span>Stitch payout configuration</span><strong>{asRecord(securitySummary?.gateway_readiness)?.stitch_payout === true ? "Ready" : "Missing configuration"}</strong></div>
          <h3>RLS policy integrity</h3>
          {asRows(asRecord(securitySummary?.rls)?.tables).map((table) => <div className="admin-count-row" key={display(table.table_name)}>
            <span>{display(table.table_name)}</span>
            <strong>{table.exists === true && table.rls_enabled === true && table.rls_forced === true && table.has_policy === true ? "Protected" : "Review required"}</strong>
          </div>)}
        </section>
        <section className="admin-list-card">
          <h2>Immutable admin audit log</h2>
          {auditLogs.map((entry) => <div className="admin-count-row" key={entry.id}>
            <span>{new Date(entry.created_at).toLocaleString()} · {entry.action} · {entry.target_id ?? "—"}</span>
            <strong>{entry.target_type}</strong>
          </div>)}
          <p className="admin-footnote">Audit entries are append-only. Gateway secrets are never returned by this interface.</p>
        </section>
      </>}
      </>}
    </div>
  </main>;
}

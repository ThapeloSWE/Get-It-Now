export type AdminLeadCount = { label: string; count: number };
export type AdminLeadCounts = {
  total: number;
  byRole: AdminLeadCount[];
  byDistrict: AdminLeadCount[];
};
export type AdminCommercialMetrics = {
  activeVendors: number;
  paidOrders: number;
  gmvMinor: number;
};

const roles = ["Buyer", "Vendor", "Driver"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseCount(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

export function parseAdminLeadCounts(rows: unknown): AdminLeadCounts | null {
  if (!Array.isArray(rows)) return null;
  const byRole = new Map<string, number>();
  const byDistrict = new Map<string, number>();

  for (const row of rows) {
    if (!isRecord(row) || typeof row.kind !== "string" || typeof row.label !== "string") return null;
    const count = parseCount(row.count);
    if (count === null || !row.label.trim()) return null;
    const target = row.kind === "role" ? byRole : row.kind === "district" ? byDistrict : null;
    if (!target || (row.kind === "role" && !roles.some((role) => role === row.label))) return null;
    const accumulated = (target.get(row.label) ?? 0) + count;
    if (!Number.isSafeInteger(accumulated)) return null;
    target.set(row.label, accumulated);
  }

  const roleCounts = roles.map((label) => ({ label, count: byRole.get(label) ?? 0 }));
  const districtCounts = Array.from(byDistrict, ([label, count]) => ({ label, count }))
    .sort((left, right) => right.count - left.count || left.label.localeCompare(right.label));
  const total = roleCounts.reduce((sum, entry) => sum + entry.count, 0);
  if (!Number.isSafeInteger(total)) return null;
  return {
    total,
    byRole: roleCounts,
    byDistrict: districtCounts,
  };
}

export function parseAdminCommercialMetrics(rows: unknown): AdminCommercialMetrics | null {
  if (!Array.isArray(rows)) return null;
  const parsed = new Map<string, number>();
  for (const row of rows) {
    if (!isRecord(row) || typeof row.kind !== "string") return null;
    const count = parseCount(row.count);
    if (count === null || parsed.has(row.kind)) return null;
    if (row.kind !== "active_vendors" && row.kind !== "paid_orders" && row.kind !== "gmv_minor") return null;
    parsed.set(row.kind, count);
  }
  if (parsed.size !== 3) return null;
  const activeVendors = parsed.get("active_vendors");
  const paidOrders = parsed.get("paid_orders");
  const gmvMinor = parsed.get("gmv_minor");
  if (activeVendors === undefined || paidOrders === undefined || gmvMinor === undefined) return null;
  return { activeVendors, paidOrders, gmvMinor };
}

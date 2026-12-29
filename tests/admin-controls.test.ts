import assert from "node:assert/strict";
import { test } from "node:test";
import { hasMasterAdminAccess, hasMasterAdminRole } from "../lib/server/admin-auth.ts";
import { parseAdminLeadCounts } from "../lib/server/admin-lead-counts.ts";

test("master admin authorization requires trusted app metadata and AAL2", () => {
  assert.equal(hasMasterAdminRole({ role: "master_admin" }), true);
  assert.equal(hasMasterAdminAccess({ role: "master_admin" }, "aal2"), true);
  assert.equal(hasMasterAdminAccess({ role: "master_admin" }, "aal1"), false);
  assert.equal(hasMasterAdminAccess({ role: "master_admin" }, null), false);
  assert.equal(hasMasterAdminRole({ role: "master_admin" }), true);
  assert.equal(hasMasterAdminAccess({ role: "customer" }, "aal2"), false);
  assert.equal(hasMasterAdminAccess(null, "aal2"), false);
  assert.equal(hasMasterAdminAccess({ user_metadata: { role: "master_admin" } }, "aal2"), false);
});

test("lead count response includes zero roles and sorts districts by count", () => {
  assert.deepEqual(parseAdminLeadCounts([
    { kind: "role", label: "Vendor", count: "3" },
    { kind: "role", label: "Buyer", count: 5 },
    { kind: "district", label: "Jane Furse", count: 3 },
    { kind: "district", label: "Sekhukhune", count: 5 },
  ]), {
    total: 8,
    byRole: [
      { label: "Buyer", count: 5 },
      { label: "Vendor", count: 3 },
      { label: "Driver", count: 0 },
    ],
    byDistrict: [
      { label: "Sekhukhune", count: 5 },
      { label: "Jane Furse", count: 3 },
    ],
  });
  assert.deepEqual(parseAdminLeadCounts([]), {
    total: 0,
    byRole: [{ label: "Buyer", count: 0 }, { label: "Vendor", count: 0 }, { label: "Driver", count: 0 }],
    byDistrict: [],
  });
});

test("lead count parser fails closed on malformed or overflowing aggregates", () => {
  for (const rows of [
    null,
    [{ kind: "email", label: "secret@example.test", count: 1 }],
    [{ kind: "role", label: "master_admin", count: 1 }],
    [{ kind: "district", label: " ", count: 1 }],
    [{ kind: "role", label: "Buyer", count: -1 }],
    [{ kind: "role", label: "Buyer", count: Number.MAX_SAFE_INTEGER + 1 }],
    [{ kind: "role", label: "Buyer", count: Number.MAX_SAFE_INTEGER }, { kind: "role", label: "Vendor", count: 1 }],
  ]) {
    assert.equal(parseAdminLeadCounts(rows), null);
  }
});

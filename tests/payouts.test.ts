import assert from "node:assert/strict";
import { test } from "node:test";
import { createDiscoveryEftBatchCsv } from "../lib/payments/payouts.ts";

test("Discovery EFT CSV quotes fields and neutralizes spreadsheet formulas", () => {
  const csv = createDiscoveryEftBatchCsv("GIN-DISB-12345678123412341234123412345678", [{
    recipientType: "vendor",
    recipientName: "=cmd",
    bankSnapshot: {
      bankName: "Bank, Ltd",
      accountHolder: "Jane \"Vendor\"",
      accountNumber: "123456789",
      branchCode: "123456",
      accountType: "cheque",
    },
    orderId: null,
    bookingId: null,
    netMinor: 7500,
  }]);
  assert.match(csv, /"'=cmd"/);
  assert.match(csv, /"Bank, Ltd"/);
  assert.match(csv, /"Jane ""Vendor"""/);
  assert.match(csv, /"7500","ZAR"/);
});

test("Discovery EFT CSV rejects invalid batch references and amounts", () => {
  assert.throws(() => createDiscoveryEftBatchCsv("invalid", []), /invalid_batch_reference/);
  assert.throws(() => createDiscoveryEftBatchCsv("GIN-DISB-12345678123412341234123412345678", [{
    recipientType: "driver",
    recipientName: "Driver",
    bankSnapshot: {},
    orderId: null,
    bookingId: null,
    netMinor: 0,
  }]), /invalid_net_minor/);
});

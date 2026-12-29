import test from "node:test";
import assert from "node:assert/strict";
import { getSafeInternalRedirect, getSignupRedirect } from "../lib/auth/redirects.ts";

test("signup redirects send each account role to its onboarding destination", () => {
  assert.equal(getSignupRedirect("buyer"), "/account");
  assert.equal(getSignupRedirect("vendor"), "/vendor/onboarding");
  assert.equal(getSignupRedirect("driver"), "/driver");
});

test("auth redirects preserve safe internal paths and reject external destinations", () => {
  assert.equal(getSafeInternalRedirect("/account?section=profile"), "/account?section=profile");
  assert.equal(getSafeInternalRedirect("/orders/tracking/123#status"), "/orders/tracking/123#status");
  assert.equal(getSafeInternalRedirect("https://example.com"), "/checkout");
  assert.equal(getSafeInternalRedirect("//example.com"), "/checkout");
  assert.equal(getSafeInternalRedirect("/\\example.com"), "/checkout");
  assert.equal(getSafeInternalRedirect(null, "/account"), "/account");
});

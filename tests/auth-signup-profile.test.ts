import assert from "node:assert/strict";
import { test } from "node:test";
import { getSignupProfileDefaults } from "../lib/auth/signup-profile.ts";

test("signup profile defaults split the full name and preserve the submitted phone", () => {
  assert.deepEqual(getSignupProfileDefaults({
    full_name: "  Thato Mokoena  ",
    phone: "  0821234567 ",
  }), {
    firstName: "Thato",
    lastName: "Mokoena",
    phone: "0821234567",
  });
});

test("explicit name parts take precedence over the full-name fallback", () => {
  assert.deepEqual(getSignupProfileDefaults({
    full_name: "Thato Mokoena",
    first_name: "T",
    last_name: "M",
  }), {
    firstName: "T",
    lastName: "M",
    phone: "",
  });
});

import assert from "node:assert/strict";
import test from "node:test";
import { serviceBookingIntakeSchema } from "../lib/services/booking-intake.ts";

test("accepts a booking without recipient details", () => {
  assert.deepEqual(serviceBookingIntakeSchema.parse({ notes: "Please call when nearby." }), {
    notes: "Please call when nearby.",
  });
});

test("requires and normalizes a South African recipient contact for third-party bookings", () => {
  const result = serviceBookingIntakeSchema.safeParse({
    bookForSomeoneElse: true,
    recipientName: " Lindiwe Mokoena ",
    recipientPhone: "071 234 5678",
  });
  assert.equal(result.success, true);
  if (result.success) assert.equal(result.data.recipientPhone, "+27712345678");
});

test("rejects third-party bookings with incomplete or invalid contact details", () => {
  assert.equal(serviceBookingIntakeSchema.safeParse({ bookForSomeoneElse: true }).success, false);
  assert.equal(serviceBookingIntakeSchema.safeParse({
    bookForSomeoneElse: true,
    recipientName: "Lindiwe",
    recipientPhone: "123",
  }).success, false);
});

import assert from "node:assert/strict";
import test from "node:test";
import { faqs } from "../lib/help/faqs.ts";

test("publishes 100 uniquely identified FAQs across all help categories", () => {
  assert.equal(faqs.length, 100);
  assert.equal(new Set(faqs.map((faq) => faq.id)).size, 100);
  assert.equal(new Set(faqs.map((faq) => faq.category)).size, 10);
  assert.ok(faqs.every((faq) => faq.question.trim() && faq.answer.trim()));
});

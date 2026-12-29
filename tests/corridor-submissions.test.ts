import assert from "node:assert/strict";
import { test } from "node:test";
import { corridorLocationSchema, corridorSubmissionSchema } from "../lib/server/corridor-submissions.ts";
import { isSameOriginSubmission } from "../lib/server/early-access.ts";

test("corridor submission accepts trimmed names in a South African province", () => {
  assert.deepEqual(corridorSubmissionSchema.parse({
    townName: "  Jane Furse ",
    provinceName: "Limpopo",
    corridorName: "  Madibong  ",
  }), {
    townName: "Jane Furse",
    provinceName: "Limpopo",
    corridorName: "Madibong",
  });
});

test("corridor submission rejects unknown provinces, short names, and unexpected fields", () => {
  assert.equal(corridorSubmissionSchema.safeParse({
    townName: "Jane Furse",
    provinceName: "Atlantis",
    corridorName: "Madibong",
  }).success, false);
  assert.equal(corridorSubmissionSchema.safeParse({
    townName: "J",
    provinceName: "Limpopo",
    corridorName: "M",
  }).success, false);
  assert.equal(corridorSubmissionSchema.safeParse({
    townName: "Jane Furse",
    provinceName: "Limpopo",
    corridorName: "Madibong",
    isVerified: true,
  }).success, false);
  assert.equal(corridorLocationSchema.safeParse({
    townName: "Jane Furse",
    provinceName: "Limpopo",
    corridorName: "Madibong",
  }).success, false);
});

test("corridor submission origin guard rejects cross-origin and missing-origin requests", () => {
  const crossOrigin = new Request("https://getitnow.org.za/api/locations/corridors", {
    method: "POST",
    headers: { origin: "https://untrusted.example", "content-type": "application/json" },
    body: JSON.stringify({ townName: "Jane Furse", provinceName: "Limpopo", corridorName: "Madibong" }),
  });
  assert.equal(isSameOriginSubmission(crossOrigin), false);
  const missingOrigin = new Request("https://getitnow.org.za/api/locations/corridors", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ townName: "Jane Furse", provinceName: "Atlantis", corridorName: "Madibong" }),
  });
  assert.equal(isSameOriginSubmission(missingOrigin), false);
});

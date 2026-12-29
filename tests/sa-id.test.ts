import assert from "node:assert/strict";
import test from "node:test";
import { isValidSouthAfricanId } from "../lib/sa-id.ts";

test("validates South African ID length, birth date, and checksum", () => {
  assert.equal(isValidSouthAfricanId("8001015009087"), true);
  assert.equal(isValidSouthAfricanId("8002315009087"), false);
  assert.equal(isValidSouthAfricanId("8001015009088"), false);
  assert.equal(isValidSouthAfricanId("800101500908"), false);
});

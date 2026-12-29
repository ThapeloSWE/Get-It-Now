import assert from "node:assert/strict";
import { test } from "node:test";
import { createSupabaseFetch } from "../lib/supabase/fetch.ts";

test("Supabase fetch preserves the original network error", async () => {
  const originalFetch = globalThis.fetch;
  const networkError = new TypeError("connection refused");
  globalThis.fetch = async () => { throw networkError; };

  try {
    await assert.rejects(
      createSupabaseFetch()(new Request("https://supabase.example/auth/v1/user")),
      (error: unknown) => error === networkError,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

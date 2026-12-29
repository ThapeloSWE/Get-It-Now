import { createBrowserClient } from "@supabase/ssr";
import { getSupabaseConfig } from "./config";
import { createSupabaseFetch } from "./fetch";

export function createSupabaseBrowserClient() {
  if (typeof window === "undefined") {
    throw new Error("Supabase browser client can only be created in the browser");
  }
  const config = getSupabaseConfig();
  if (!config) {
    throw new Error("Supabase browser environment is not configured");
  }
  return createBrowserClient(config.url, config.key, {
    global: { fetch: createSupabaseFetch() },
  });
}

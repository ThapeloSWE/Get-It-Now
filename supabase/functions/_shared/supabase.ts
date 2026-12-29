import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

export function createAdminClient(): SupabaseClient {
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) {
    throw new Error("Supabase environment is not configured");
  }
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

// Validates the caller's access token with Supabase Auth and returns the user id.
export async function getAuthenticatedUserId(
  admin: SupabaseClient,
  req: Request,
): Promise<string | null> {
  const header = req.headers.get("Authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match) return null;

  const { data, error } = await admin.auth.getUser(match[1]);
  if (error || !data.user) return null;
  return data.user.id;
}

// Constant-time comparison for the shared secret used by internal callers.
export function isValidInternalSecret(req: Request): boolean {
  const expected = Deno.env.get("DISPATCH_INTERNAL_SECRET") ?? "";
  const provided = req.headers.get("x-dispatch-secret") ?? "";
  if (expected.length < 32) return false;

  const encoder = new TextEncoder();
  const a = encoder.encode(expected);
  const b = encoder.encode(provided);
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ (b[i] ?? 0);
  }
  return diff === 0;
}

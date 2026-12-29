import { hasMasterAdminAccess, hasMasterAdminRole } from "./admin-auth.ts";
import { createSupabaseServerClient } from "../supabase/server";

type AdminContext = {
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  userId: string;
};

export async function requireAdminApi(): Promise<AdminContext | Response> {
  let supabase: AdminContext["supabase"];
  try {
    supabase = await createSupabaseServerClient();
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: { "cache-control": "no-store" } });
  }
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) {
    return Response.json({ error: "authentication_required" }, { status: 401, headers: { "cache-control": "no-store" } });
  }
  if (!hasMasterAdminRole(user.app_metadata)) {
    return Response.json({ error: "master_admin_required" }, { status: 403, headers: { "cache-control": "no-store" } });
  }
  const { data: assurance, error: assuranceError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (assuranceError) {
    return Response.json({ error: "mfa_verification_unavailable" }, { status: 503, headers: { "cache-control": "no-store" } });
  }
  if (!hasMasterAdminAccess(user.app_metadata, assurance.currentLevel)) {
    return Response.json({ error: "mfa_required" }, { status: 403, headers: { "cache-control": "no-store" } });
  }
  return { supabase, userId: user.id };
}

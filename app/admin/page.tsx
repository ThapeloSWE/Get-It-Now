import "../../components/admin/admin.css";
import { AdminDashboard } from "../../components/admin/AdminDashboard";
import { AdminPortalEntry } from "../../components/PortalEntry";
import { hasMasterAdminRole } from "../../lib/server/admin-auth";
import { createSupabaseServerClient } from "../../lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  let supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  try {
    supabase = await createSupabaseServerClient();
  } catch {
    return <AdminPortalEntry state="unavailable" />;
  }
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return <AdminPortalEntry state="signin" />;
  if (!hasMasterAdminRole(user.app_metadata)) {
    return <AdminPortalEntry state="access" />;
  }
  return <AdminDashboard />;
}

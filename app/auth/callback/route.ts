import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "../../../lib/supabase/server";
import { getSafeInternalRedirect } from "../../../lib/auth/redirects";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const url = new URL(request.url);
  const supabase = await createSupabaseServerClient();
  const nextPath = getSafeInternalRedirect(url.searchParams.get("next"), "/");
  const code = url.searchParams.get("code");
  if (!code) {
    return NextResponse.redirect(new URL("/login?error=auth", request.url));
  }

  const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(code);
  if (exchangeError) {
    console.error(JSON.stringify({ event: "auth_callback_exchange_failed", message: exchangeError.message }));
    return NextResponse.redirect(new URL("/login?error=auth", request.url));
  }

  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) {
    console.error(JSON.stringify({ event: "auth_callback_user_missing", message: userError?.message }));
    return NextResponse.redirect(new URL("/login?error=auth", request.url));
  }

  const firstName = typeof user.user_metadata.first_name === "string" ? user.user_metadata.first_name.trim() : "";
  const lastName = typeof user.user_metadata.last_name === "string" ? user.user_metadata.last_name.trim() : "";
  const metadataFullName = typeof user.user_metadata.full_name === "string" ? user.user_metadata.full_name.trim() : "";
  const fullName = (metadataFullName || `${firstName} ${lastName}`.trim() || user.email?.split("@")[0] || "Customer").slice(0, 160);
  const displayName = fullName.slice(0, 120);
  const phone = typeof user.user_metadata.phone === "string" ? user.user_metadata.phone.trim() : "";
  const defaultTown = typeof user.user_metadata.default_town === "string" ? user.user_metadata.default_town.trim() : "";
  const profile = { id: user.id, display_name: displayName, full_name: fullName };
  if (phone) Object.assign(profile, { phone });
  if (defaultTown) Object.assign(profile, { default_town: defaultTown });
  const { error: profileError } = await supabase
    .from("profiles")
    .upsert(profile, { onConflict: "id" });

  if (profileError) {
    console.error(JSON.stringify({ event: "auth_profile_setup_failed", message: profileError.message }));
    return NextResponse.redirect(new URL(nextPath, request.url));
  }

  const adminEmail = process.env.MASTER_ADMIN_EMAIL?.trim().toLowerCase();
  if (adminEmail && user.email?.trim().toLowerCase() === adminEmail
    && user.app_metadata.role !== "master_admin") {
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    if (!serviceKey || !supabaseUrl) {
      console.error(JSON.stringify({ event: "master_admin_role_setup_failed", reason: "admin_environment_missing" }));
      return NextResponse.redirect(new URL(nextPath, request.url));
    }
    const adminClient = createClient(supabaseUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { error: roleError } = await adminClient.auth.admin.updateUserById(user.id, {
      app_metadata: { ...user.app_metadata, role: "master_admin" },
    });
    if (roleError) {
      console.error(JSON.stringify({ event: "master_admin_role_setup_failed", message: roleError.message }));
      return NextResponse.redirect(new URL(nextPath, request.url));
    }
    const { error: refreshError } = await supabase.auth.refreshSession();
    if (refreshError) {
      console.error(JSON.stringify({ event: "master_admin_session_refresh_failed", message: refreshError.message }));
      return NextResponse.redirect(new URL(nextPath, request.url));
    }
  }

  const { error: staffClaimError } = await supabase.rpc("claim_vendor_staff_access");
  if (staffClaimError) {
    console.error(JSON.stringify({ event: "auth_vendor_staff_claim_failed", message: staffClaimError.message }));
    return NextResponse.redirect(new URL(nextPath, request.url));
  }

  return NextResponse.redirect(new URL(nextPath, request.url));
}

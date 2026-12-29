import { AccountDashboard } from "../../components/customer/AccountDashboard";
import { PortalEntry } from "../../components/PortalEntry";
import { BrandLogo } from "../../components/BrandLogo";
import { createSupabaseServerClient } from "../../lib/supabase/server";
import { redirect } from "next/navigation";
import "../../components/admin/admin.css";

export const dynamic = "force-dynamic";

export default async function AccountPage({ searchParams }: {
  searchParams: Promise<{ section?: string | string[] }>;
}) {
  const params = await searchParams;
  const initialSection = typeof params.section === "string" ? params.section : "";
  let supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  try {
    supabase = await createSupabaseServerClient();
  } catch {
    return <PortalEntry kind="buyer" unavailable />;
  }
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError) {
    console.error(JSON.stringify({ event: "buyer_account_auth_check_failed", message: authError.message }));
    return <PortalEntry kind="buyer" unavailable />;
  }
  if (!user) {
    const accountPath = initialSection
      ? `/account?section=${encodeURIComponent(initialSection)}`
      : "/account";
    redirect(`/login?next=${encodeURIComponent(accountPath)}`);
  }

  const [
    { data: profile, error: profileError },
    { data: addresses, error: addressError },
    { data: favorites, error: favoriteError },
    { data: orders, error: orderError },
  ] = await Promise.all([
    supabase.from("profiles")
      .select("display_name,full_name,phone,default_town,wallet_balance_minor,referral_code,low_data_mode,default_substitution_rule,cutlery_default,notification_prefs")
      .eq("id", user.id)
      .maybeSingle(),
    supabase.from("buyer_addresses").select("id,label,province,district,street_address,landmark_notes,latitude,longitude,handover_preference,is_default")
      .eq("user_id", user.id).order("is_default", { ascending: false }),
    supabase.from("buyer_favorites_and_lists").select("id,list_type,name,vendor_id,items")
      .eq("user_id", user.id).order("created_at", { ascending: false }),
    supabase.from("orders").select("id,status,created_at,order_handoff_pins(pin,expires_at)")
      .eq("customer_id", user.id).order("created_at", { ascending: false }).limit(50),
  ]);
  if (profileError || addressError || favoriteError || orderError || !profile) {
    return <main className="portal-shell"><p role="alert">Account data is unavailable. Apply the unified controls migration and retry.</p></main>;
  }
  return <main className="portal-shell">
    <header className="portal-header"><a href="/"><BrandLogo theme="dark" /></a><span>BUYER ACCOUNT</span></header>
    <AccountDashboard
      email={user.email ?? ""}
      phone={profile.phone}
      defaultTown={profile.default_town}
      profile={profile}
      addresses={addresses ?? []}
      favorites={favorites ?? []}
      initialSection={initialSection}
      orders={(orders ?? []).map((order) => {
        const pinRow = Array.isArray(order.order_handoff_pins) ? order.order_handoff_pins[0] : order.order_handoff_pins;
        return { id: order.id, status: order.status, created_at: order.created_at, pin: pinRow?.pin ?? null };
      })}
    />
  </main>;
}

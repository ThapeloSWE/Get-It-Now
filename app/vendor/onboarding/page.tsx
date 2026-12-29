import Link from "next/link";
import { redirect } from "next/navigation";
import { VendorOnboardingForm } from "../../../components/vendor/VendorOnboardingForm";
import { createSupabaseServerClient } from "../../../lib/supabase/server";
import { getSignupProfileDefaults } from "../../../lib/auth/signup-profile";
import "../../../components/admin/admin.css";

export const dynamic = "force-dynamic";

export default async function VendorOnboardingPage({ searchParams }: { searchParams: Promise<{ district?: string }> }) {
  const params = await searchParams;
  let supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  try {
    supabase = await createSupabaseServerClient();
  } catch {
    return <main className="portal-shell"><p>Vendor onboarding is unavailable until Supabase is configured.</p></main>;
  }
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=%2Fvendor%2Fonboarding");
  const defaults = getSignupProfileDefaults(user.user_metadata);
  return <main className="portal-shell">
    <header className="portal-header"><Link href="/">Get It Now</Link><span>VENDOR ONBOARDING</span></header>
    <h1>Apply to become a partner</h1>
    <p>New stores are reviewed before appearing in the live marketplace. Provide your pickup point accurately.</p>
    <VendorOnboardingForm initialDistrict={params.district} initialFirstName={defaults.firstName}
      initialLastName={defaults.lastName} initialPhone={defaults.phone} />
  </main>;
}

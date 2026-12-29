import "../../components/admin/admin.css";
import { LoginPageContent } from "../../components/customer/LoginPageContent";
import { getSafeInternalRedirect } from "../../lib/auth/redirects";

interface LoginPageProps {
  searchParams: Promise<{ next?: string; error?: string; mode?: string; role?: string }>;
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const params = await searchParams;
  const nextPath = getSafeInternalRedirect(params.next);
  const initialMode = params.mode === "signup" ? "signup" : params.mode === "email" ? "email" : "password";
  const initialRole = params.role === "vendor" || params.role === "driver" ? params.role : "buyer";

  return <LoginPageContent nextPath={nextPath} initialMode={initialMode} initialRole={initialRole}
    hasAuthError={params.error === "auth" || params.error === "admin_config"} />;
}

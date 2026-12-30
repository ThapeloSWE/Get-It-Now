"use client";

import { useState } from "react";
import { useLocale } from "../LocaleProvider";
import { createSupabaseBrowserClient } from "../../lib/supabase/browser";
import { getSignupRedirect, type SignupRole } from "../../lib/auth/redirects";

export type AccountAccessMode = "password" | "email" | "signup";

export function AccountAccessForm({
  nextPath,
  hasAuthError,
  initialMode = "password",
  initialRole = "buyer",
}: Readonly<{
  nextPath: string;
  hasAuthError: boolean;
  initialMode?: AccountAccessMode;
  initialRole?: SignupRole;
}>) {
  const { t } = useLocale();
  const [mode, setMode] = useState<"signin" | "signup">(initialMode === "signup" ? "signup" : "signin");
  const [signInMethod, setSignInMethod] = useState<"password" | "email">(initialMode === "email" ? "email" : "password");
  const [role, setRole] = useState<SignupRole>(initialRole);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [sent, setSent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(hasAuthError ? t("auth.initialError") : "");

  function callbackUrl(path: string) {
    const origin = process.env.NODE_ENV === "production"
      ? "https://getitnow.org.za"
      : window.location.origin;
    const callback = new URL("/auth/callback", origin);
    callback.searchParams.set("next", path);
    return callback.toString();
  }

  function switchMode(nextMode: "signin" | "signup") {
    setMode(nextMode);
    setSent(false);
    setError("");
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    const form = new FormData(event.currentTarget);
    const cleanEmail = email.trim().toLowerCase();

    try {
      const supabase = createSupabaseBrowserClient();
      if (mode === "signin" && signInMethod === "password") {
        const { data, error: authError } = await supabase.auth.signInWithPassword({ email: cleanEmail, password });
        if (authError) throw authError;
        if (!data.session || !data.user) throw new Error(t("auth.genericError"));
        const { data: verifiedUser, error: verifyError } = await supabase.auth.getUser();
        if (verifyError || !verifiedUser.user) {
          throw new Error("Your sign-in was accepted, but the session could not be confirmed. Please retry.");
        }
        window.location.replace(nextPath);
        return;
      }

      if (mode === "signin") {
        const { error: authError } = await supabase.auth.signInWithOtp({
          email: cleanEmail,
          options: { emailRedirectTo: callbackUrl(nextPath) },
        });
        if (authError) throw authError;
        setSent(true);
        return;
      }

      const fullName = String(form.get("fullName") ?? "").trim();
      const [firstName = "", ...lastNames] = fullName.split(/\s+/);
      const signupNext = getSignupRedirect(role);
      const { data, error: authError } = await supabase.auth.signUp({
        email: cleanEmail,
        password,
        options: {
          emailRedirectTo: callbackUrl(signupNext),
          data: {
            role,
            first_name: firstName,
            last_name: lastNames.join(" "),
            full_name: fullName,
            display_name: fullName,
            phone: String(form.get("phone") ?? "").trim(),
            default_town: role === "buyer" ? String(form.get("defaultTown") ?? "").trim() : "",
          },
        },
      });
      if (authError) throw authError;
      if (data.session) {
        window.location.replace(signupNext);
        return;
      }
      setSent(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("auth.genericError"));
    } finally {
      setSubmitting(false);
    }
  }

  if (sent) {
    return (
      <section className="admin-card login-card" aria-live="polite">
        <h2>{t("auth.checkEmail")}</h2>
        <p>{t("auth.emailSent")} <strong>{email.trim()}</strong>.</p>
        <p className="login-muted">{t("auth.emailInstructions")}</p>
        <button className="admin-secondary-button account-back-button" type="button" onClick={() => switchMode("signin")}>
          {t("auth.backToSignIn")}
        </button>
      </section>
    );
  }

  return (
    <form className="admin-card login-card" onSubmit={(event) => void submit(event)}>
      <div className="account-mode-tabs" role="tablist" aria-label={t("auth.accountTitle")}>
        <button type="button" role="tab" aria-selected={mode === "signin"} onClick={() => switchMode("signin")}>
          {t("auth.modeSignIn")}
        </button>
        <button type="button" role="tab" aria-selected={mode === "signup"} onClick={() => switchMode("signup")}>
          {t("auth.modeCreate")}
        </button>
      </div>

      {mode === "signin" && (
        <div className="account-auth-options" role="group" aria-label={t("auth.methodLabel")}>
          <button type="button" aria-pressed={signInMethod === "password"}
            onClick={() => setSignInMethod("password")}>{t("auth.passwordOption")}</button>
          <button type="button" aria-pressed={signInMethod === "email"}
            onClick={() => setSignInMethod("email")}>{t("auth.emailOption")}</button>
        </div>
      )}

      {mode === "signup" && <>
        <fieldset className="account-role-fieldset">
          <legend>{t("auth.roleLabel")}</legend>
          <div className="account-role-grid">
            {([
              ["buyer", t("auth.buyer"), t("auth.buyerHint")],
              ["vendor", t("auth.vendor"), t("auth.vendorHint")],
              ["driver", t("auth.driver"), t("auth.driverHint")],
            ] as const).map(([value, label, description]) => (
              <button type="button" key={value} aria-pressed={role === value}
                onClick={() => setRole(value)}>
                <strong>{label}</strong><span>{description}</span>
              </button>
            ))}
          </div>
        </fieldset>
        <label htmlFor="account-full-name">{t("auth.fullName")}</label>
        <input id="account-full-name" name="fullName" autoComplete="name" minLength={2} maxLength={160} required />
      </>}

      <label htmlFor="account-email">{t("auth.emailAddress")}</label>
      <input id="account-email" name="email" type="email" autoComplete="email" maxLength={254} required
        value={email} onChange={(event) => setEmail(event.target.value)} />

      {mode === "signup" && <>
        <label htmlFor="account-phone">{t("auth.phone")}</label>
        <input id="account-phone" name="phone" type="tel" autoComplete="tel" minLength={10} maxLength={25} required />
        {role === "buyer" && <>
          <label htmlFor="account-default-town">{t("auth.defaultTown")}</label>
          <input id="account-default-town" name="defaultTown" autoComplete="address-level2" maxLength={120} required />
        </>}
      </>}

      {(mode === "signup" || signInMethod === "password") && <>
        <label htmlFor="account-password">{t("auth.password")}</label>
        <input id="account-password" name="password" type="password"
          autoComplete={mode === "signup" ? "new-password" : "current-password"}
          minLength={8} required value={password} onChange={(event) => setPassword(event.target.value)} />
      </>}
      {error && <p className="admin-alert login-error" role="alert">{error}</p>}
      <button className="admin-primary-button account-submit-button" type="submit" disabled={submitting}>
        {submitting ? t("auth.wait") : mode === "signup"
          ? t("auth.createSubmit")
          : signInMethod === "password" ? t("auth.passwordSubmit") : t("auth.emailSubmit")}
      </button>
    </form>
  );
}

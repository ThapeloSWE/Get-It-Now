"use client";

import Link from "next/link";
import { useState } from "react";
import { createSupabaseBrowserClient } from "../lib/supabase/browser";
import type { AuthStatus } from "./useAuthStatus";

export function AuthHeaderAction({ status, className }: { status: AuthStatus; className: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function signOut() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/account/sessions", { method: "POST" });
      if (!response.ok) throw new Error("Server session could not be cleared.");
      await createSupabaseBrowserClient().auth.signOut({ scope: "local" }).catch(() => undefined);
      window.location.replace("/");
    } catch {
      setError("Could not sign out. Try again.");
      setBusy(false);
    }
  }

  return <>
    {status === "signed-in"
      ? <button className={className} type="button" onClick={() => void signOut()} disabled={busy}>
        {busy ? "Logging out…" : "Log out"}
      </button>
      : status === "loading" ? null
        : <Link className={className} href="/login?next=%2Faccount">Login</Link>}
    {status === "error" && <span className="auth-action-error" role="status">Sign-in status could not be checked.</span>}
    {error && <span className="auth-action-error" role="alert">{error}</span>}
  </>;
}

"use client";

import { useEffect, useState } from "react";
import { createSupabaseBrowserClient } from "../lib/supabase/browser";

export type AuthStatus = "loading" | "signed-in" | "signed-out" | "error";

export function useAuthStatus(): AuthStatus {
  const [status, setStatus] = useState<AuthStatus>("loading");

  useEffect(() => {
    let active = true;
    let authEventVersion = 0;
    const supabase = createSupabaseBrowserClient();
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      authEventVersion += 1;
      if (active) setStatus(session?.user ? "signed-in" : "signed-out");
    });

    void supabase.auth.getSession().then(({ data, error }) => {
      if (!active || authEventVersion > 0) return;
      setStatus(error ? "error" : data.session?.user ? "signed-in" : "signed-out");
    }).catch(() => {
      if (active && authEventVersion === 0) setStatus("error");
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  return status;
}

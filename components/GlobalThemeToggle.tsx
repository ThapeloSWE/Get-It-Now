"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";

export function GlobalThemeToggle() {
  const pathname = usePathname();
  const [dark, setDark] = useState(false);

  useEffect(() => {
    try {
      setDark(localStorage.getItem("get-it-theme") === "dark");
    } catch (error) {
      console.warn("Theme preference could not be read", error);
    }
    const sync = (event: Event) => {
      const selected = (event as CustomEvent<boolean>).detail;
      setDark(selected);
    };
    window.addEventListener("get-it-theme-change", sync);
    return () => window.removeEventListener("get-it-theme-change", sync);
  }, []);

  function toggleTheme() {
    const next = !dark;
    setDark(next);
    document.documentElement.dataset.theme = next ? "dark" : "light";
    try {
      localStorage.setItem("get-it-theme", next ? "dark" : "light");
    } catch (error) {
      console.warn("Theme preference could not be saved", error);
    }
    window.dispatchEvent(new CustomEvent("get-it-theme-change", { detail: next }));
  }

  const hasLocalThemeToggle = pathname === "/"
    || pathname === "/account"
    || pathname === "/stores"
    || pathname.startsWith("/stores/");
  if (hasLocalThemeToggle) return null;

  return <button className="global-theme-toggle" type="button" onClick={toggleTheme}
    aria-pressed={dark} aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}>
    <span aria-hidden="true">{dark ? "☀" : "☾"}</span>
    <span>{dark ? "Dark" : "Light"} mode</span>
  </button>;
}

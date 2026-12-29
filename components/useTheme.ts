"use client";

import { useEffect, useLayoutEffect, useState } from "react";

const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

export function useTheme() {
  const [dark, setDark] = useState(false);

  useIsomorphicLayoutEffect(() => {
    try {
      const selectedDark = localStorage.getItem("get-it-theme") === "dark";
      setDark(selectedDark);
      document.documentElement.dataset.theme = selectedDark ? "dark" : "light";
    } catch {
      setDark(false);
    }

    const syncTheme = (event: StorageEvent) => {
      if (event.key === "get-it-theme") {
        const selectedDark = event.newValue !== "light";
        setDark(selectedDark);
        document.documentElement.dataset.theme = selectedDark ? "dark" : "light";
      }
    };
    const syncLocalTheme = (event: Event) => {
      const selectedDark = (event as CustomEvent<boolean>).detail;
      setDark(selectedDark);
      document.documentElement.dataset.theme = selectedDark ? "dark" : "light";
    };
    window.addEventListener("storage", syncTheme);
    window.addEventListener("get-it-theme-change", syncLocalTheme);
    return () => {
      window.removeEventListener("storage", syncTheme);
      window.removeEventListener("get-it-theme-change", syncLocalTheme);
    };
  }, []);

  function toggleTheme() {
    const next = !dark;
    setDark(next);
    try {
      localStorage.setItem("get-it-theme", next ? "dark" : "light");
    } catch {
      // Theme still works for this session when storage is unavailable.
    }
    document.documentElement.dataset.theme = next ? "dark" : "light";
    window.dispatchEvent(new CustomEvent("get-it-theme-change", { detail: next }));
  }

  return { dark, toggleTheme };
}

"use client";

import { useEffect } from "react";

export function ActionLoadingObserver() {
  useEffect(() => {
    function markLoading(event: MouseEvent) {
      const target = event.target instanceof Element ? event.target.closest("button, [role='button'], a") : null;
      if (!(target instanceof HTMLElement) || target.hasAttribute("aria-disabled") || target.hasAttribute("disabled")) return;
      target.setAttribute("aria-busy", "true");
      target.classList.add("gin-action-loading");
      window.setTimeout(() => {
        target.removeAttribute("aria-busy");
        target.classList.remove("gin-action-loading");
      }, 1200);
    }
    document.addEventListener("click", markLoading, true);
    return () => document.removeEventListener("click", markLoading, true);
  }, []);
  return null;
}

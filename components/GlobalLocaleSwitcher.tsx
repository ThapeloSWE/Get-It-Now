"use client";

import { usePathname } from "next/navigation";
import { LocaleSwitcher } from "./LocaleProvider";

export function GlobalLocaleSwitcher() {
  const pathname = usePathname();
  if (pathname === "/" || pathname === "/stores") return null;
  return <div className="global-locale-switcher"><LocaleSwitcher /></div>;
}

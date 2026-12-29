export type SignupRole = "buyer" | "vendor" | "driver";

export function getSignupRedirect(role: SignupRole): string {
  if (role === "vendor") return "/vendor/onboarding";
  if (role === "driver") return "/driver";
  return "/account";
}

export function getSafeInternalRedirect(value: string | null | undefined, fallback = "/checkout"): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return fallback;
  try {
    const target = new URL(value, "https://get-it-now.invalid");
    if (target.origin !== "https://get-it-now.invalid") return fallback;
    return `${target.pathname}${target.search}${target.hash}`;
  } catch {
    return fallback;
  }
}

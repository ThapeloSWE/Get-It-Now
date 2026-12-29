export interface SupabaseConfig {
  url: string;
  key: string;
}

const warnings = new Set<string>();

function warnOnce(message: string): void {
  if (warnings.has(message)) return;
  warnings.add(message);
  console.warn(message);
}

export function getSupabaseConfig(): SupabaseConfig | null {
  const rawUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim()
    || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();

  if (!rawUrl || !key) {
    warnOnce("Supabase is not configured. Auth and data requests are unavailable.");
    return null;
  }

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    warnOnce("Supabase URL is invalid. Auth and data requests are unavailable.");
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    warnOnce("Supabase URL must use HTTP or HTTPS. Auth and data requests are unavailable.");
    return null;
  }

  return {
    url: url.toString().replace(/\/+$/, ""),
    key,
  };
}

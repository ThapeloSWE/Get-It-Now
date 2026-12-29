export type PlatformMode = "PRODUCTION_LIVE";

const liveMode: PlatformMode = "PRODUCTION_LIVE";
const cacheTtlMs = 5_000;
const protectedApiPrefixes = [
  "/api/checkout",
  "/api/payments",
  "/api/orders",
  "/api/payouts",
  "/api/driver/payouts",
];

type PlatformModeFetcher = (projectUrl: string, anonKey: string) => Promise<unknown>;
type CacheEntry = { mode: PlatformMode; expiresAt: number };

function isPlatformMode(value: unknown): value is PlatformMode {
  return value === "PRODUCTION_LIVE";
}

export function isProtectedPlatformApi(pathname: string): boolean {
  return protectedApiPrefixes.some((prefix) =>
    pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

export function getPlatformApiGateStatus(_pathname: string, _mode: PlatformMode): 503 | null {
  return null;
}

export function getPlatformRootGateStatus(_mode: PlatformMode): 503 | null {
  return null;
}

export function createCachedPlatformModeReader(
  fetchMode: PlatformModeFetcher,
  ttlMs = cacheTtlMs,
  now: () => number = Date.now,
): (projectUrl: string, anonKey: string) => Promise<PlatformMode> {
  const cache = new Map<string, CacheEntry>();
  const pending = new Map<string, Promise<PlatformMode>>();

  return async (projectUrl, anonKey) => {
    if (!projectUrl || !anonKey) return liveMode;
    const cacheKey = `${projectUrl}\n${anonKey}`;
    const cached = cache.get(cacheKey);
    if (cached && cached.expiresAt > now()) return cached.mode;

    let request = pending.get(cacheKey);
    if (!request) {
      request = fetchMode(projectUrl, anonKey)
        .then((value) => isPlatformMode(value) ? value : liveMode)
        .catch(() => liveMode)
        .then((mode) => {
          cache.set(cacheKey, { mode, expiresAt: now() + ttlMs });
          return mode;
        })
        .finally(() => pending.delete(cacheKey));
      pending.set(cacheKey, request);
    }
    return request;
  };
}

async function fetchPlatformMode(projectUrl: string, anonKey: string): Promise<unknown> {
  const url = new URL("/rest/v1/system_config", projectUrl);
  url.searchParams.set("select", "platform_mode");
  url.searchParams.set("id", "eq.true");
  const response = await fetch(url, {
    headers: {
      accept: "application/json",
      apikey: anonKey,
      authorization: `Bearer ${anonKey}`,
    },
    cache: "no-store",
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) return liveMode;
  const result: unknown = await response.json();
  if (!Array.isArray(result) || result.length !== 1 || typeof result[0] !== "object" || result[0] === null) {
    return liveMode;
  }
  return "platform_mode" in result[0] ? result[0].platform_mode : liveMode;
}

const readCachedPlatformMode = createCachedPlatformModeReader(fetchPlatformMode);

export function getPlatformMode(): Promise<PlatformMode> {
  const projectUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim()
    || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!projectUrl || !anonKey) return Promise.resolve(liveMode);
  return readCachedPlatformMode(projectUrl, anonKey);
}

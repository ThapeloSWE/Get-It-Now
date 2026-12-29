export interface ServerEnv {
  supabaseUrl: string;
  serviceRoleKey: string;
  mapboxToken: string;
  mapboxTimeoutMs: number;
}

export class EnvError extends Error {
  readonly problems: string[];

  constructor(problems: string[]) {
    super(`Invalid environment configuration: ${problems.join("; ")}`);
    this.name = "EnvError";
    this.problems = problems;
  }
}

export type EnvSource = Record<string, string | undefined>;

// Reports every problem at once (names only, never values).
export function loadServerEnv(source: EnvSource): ServerEnv {
  const problems: string[] = [];
  const read = (name: string): string => source[name]?.trim() ?? "";

  const supabaseUrl = read("NEXT_PUBLIC_SUPABASE_URL") || read("SUPABASE_URL");
  if (supabaseUrl.length === 0) {
    problems.push("NEXT_PUBLIC_SUPABASE_URL is missing");
  } else {
    try {
      new URL(supabaseUrl);
    } catch {
      problems.push("NEXT_PUBLIC_SUPABASE_URL must be a valid URL");
    }
  }

  const serviceRoleKey = read("SUPABASE_SERVICE_ROLE_KEY");
  if (serviceRoleKey.length === 0) problems.push("SUPABASE_SERVICE_ROLE_KEY is missing");
  else if (serviceRoleKey.length < 20) problems.push("SUPABASE_SERVICE_ROLE_KEY is too short");

  const mapboxToken = read("MAPBOX_ACCESS_TOKEN");
  if (mapboxToken.length === 0) problems.push("MAPBOX_ACCESS_TOKEN is missing");
  else if (!/^(pk|sk)\.[A-Za-z0-9._-]{20,}$/.test(mapboxToken)) {
    problems.push("MAPBOX_ACCESS_TOKEN has an invalid format");
  }

  let mapboxTimeoutMs = 4000;
  const timeoutRaw = read("MAPBOX_TIMEOUT_MS");
  if (timeoutRaw.length > 0) {
    const parsed = Number(timeoutRaw);
    if (!Number.isInteger(parsed) || parsed < 500 || parsed > 15000) {
      problems.push("MAPBOX_TIMEOUT_MS must be an integer between 500 and 15000");
    } else {
      mapboxTimeoutMs = parsed;
    }
  }

  if (problems.length > 0) throw new EnvError(problems);
  return { supabaseUrl, serviceRoleKey, mapboxToken, mapboxTimeoutMs };
}

let cached: ServerEnv | undefined;

export function getServerEnv(): ServerEnv {
  cached ??= loadServerEnv(process.env);
  return cached;
}

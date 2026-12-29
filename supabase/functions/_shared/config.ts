export interface PaymentWebhookConfig {
  ozow: {
    siteCode: string;
    privateKey: string;
  };
  stitch: {
    webhookSecret: string;
  };
}

export class ConfigError extends Error {
  readonly problems: string[];

  constructor(problems: string[]) {
    super(`Invalid environment configuration: ${problems.join("; ")}`);
    this.name = "ConfigError";
    this.problems = problems;
  }
}

// Reports every problem at once (names only, never values) so a bad deploy is fixed in one pass.
export function loadPaymentWebhookConfig(
  get: (name: string) => string | undefined,
): PaymentWebhookConfig {
  const problems: string[] = [];

  const required = (name: string, validate?: (value: string) => string | null): string => {
    const value = get(name)?.trim() ?? "";
    if (value.length === 0) {
      problems.push(`${name} is missing`);
      return "";
    }
    const failure = validate?.(value) ?? null;
    if (failure) {
      problems.push(`${name} ${failure}`);
      return "";
    }
    return value;
  };

  required("SUPABASE_URL", (v) => {
    try {
      new URL(v);
      return null;
    } catch {
      return "must be a valid URL";
    }
  });
  required("SUPABASE_SERVICE_ROLE_KEY", (v) => (v.length >= 20 ? null : "is too short"));
  required("DISPATCH_INTERNAL_SECRET", (v) => (v.length >= 32 ? null : "must be at least 32 characters"));

  const siteCode = required("OZOW_SITE_CODE", (v) => (/^[A-Za-z0-9-]{3,40}$/.test(v) ? null : "has an invalid format"));
  const privateKey = required("OZOW_PRIVATE_KEY", (v) => (v.length >= 16 ? null : "is too short"));
  const webhookSecret = required(
    "STITCH_WEBHOOK_SECRET",
    (v) =>
      (/^whsec_[A-Za-z0-9+/]+={0,2}$/.test(v) || v.length >= 32
        ? null
        : 'must be a Svix "whsec_" signing secret or at least 32 characters for x-stitch-signature HMAC'),
  );

  if (problems.length > 0) throw new ConfigError(problems);

  return {
    ozow: { siteCode, privateKey },
    stitch: { webhookSecret },
  };
}

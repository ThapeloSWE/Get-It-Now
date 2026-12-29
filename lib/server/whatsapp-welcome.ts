import type { EarlyAccessSignup } from "./early-access.ts";
import type { Logger } from "./log.ts";

export async function triggerWhatsAppWelcome(
  phone: string,
  role: EarlyAccessSignup["role"],
  name: string,
  config: { url: string | undefined; token: string | undefined },
  log: Logger,
  send: typeof fetch = fetch,
): Promise<"accepted" | "failed" | "unavailable"> {
  if (!config.url || !config.token) {
    log.error("early_access.welcome_unconfigured");
    return "unavailable";
  }
  let url: URL;
  try {
    url = new URL(config.url);
    if (url.protocol !== "https:" || url.username || url.password) throw new Error("invalid URL");
  } catch {
    log.error("early_access.welcome_invalid_url");
    return "unavailable";
  }
  try {
    const response = await send(url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${config.token}` },
      body: JSON.stringify({ phone, role, name }),
      signal: AbortSignal.timeout(5000),
      redirect: "error",
    });
    if (!response.ok) {
      log.error("early_access.welcome_rejected", { status: response.status });
      return "failed";
    }
    return "accepted";
  } catch {
    log.error("early_access.welcome_failed");
    return "failed";
  }
}

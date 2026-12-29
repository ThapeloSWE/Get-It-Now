import { z } from "zod";
import type { Logger } from "./log.ts";
import { getProvinceDistricts, SOUTH_AFRICAN_PROVINCES, type SouthAfricanProvince } from "../south-africa.ts";

const signupSchema = z.object({
  requestId: z.string().uuid(),
  firstName: z.string().trim().min(1).max(60),
  lastName: z.string().trim().min(1).max(60),
  email: z.string().trim().email().max(254),
  phone: z.string().trim().min(10).max(25).regex(/^\+?[0-9 ()-]+$/)
    .refine((value) => value.replace(/\D/g, "").length >= 10 && value.replace(/\D/g, "").length <= 15),
  role: z.enum(["customer", "vendor", "driver"]),
  district: z.string().trim().min(2).max(120).refine((value) => {
    const separator = " — ";
    const separatorIndex = value.indexOf(separator);
    if (separatorIndex < 1) return false;
    const province = value.slice(0, separatorIndex);
    const district = value.slice(separatorIndex + separator.length);
    if (!SOUTH_AFRICAN_PROVINCES.includes(province as SouthAfricanProvince)) return false;
    return getProvinceDistricts(province).includes(district);
  }),
  consent: z.literal(true),
}).strict().transform(({ firstName, lastName, ...signup }) => ({
  ...signup,
  fullName: `${firstName} ${lastName}`.trim(),
}));

export type EarlyAccessSignup = z.infer<typeof signupSchema>;

export interface EarlyAccessDeps {
  log: Logger;
  save: (signup: EarlyAccessSignup) => Promise<{ saved: boolean; error: boolean; created?: boolean }>;
  welcome?: (signup: EarlyAccessSignup) => Promise<"accepted" | "failed" | "unavailable">;
}

const maxBytes = 4096;

export function isSameOriginSubmission(request: Request): boolean {
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  if (!origin || (site && site !== "same-origin")) return false;
  const url = new URL(request.url);
  const host = request.headers.get("host") ?? url.host;
  const protocol = request.headers.get("x-forwarded-proto") ?? url.protocol.slice(0, -1);
  return origin === `${protocol}://${host}`;
}

export async function handleEarlyAccess(req: Request, deps: EarlyAccessDeps): Promise<Response> {
  const respond = (status: number, body: Record<string, string>) =>
    Response.json(body, { status, headers: { "cache-control": "no-store" } });

  if (!req.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return respond(415, { error: "unsupported_media_type" });
  }
  const declaredLength = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    return respond(413, { error: "payload_too_large" });
  }

  let raw = "";
  const reader = req.body?.getReader();
  if (!reader) return respond(400, { error: "invalid_body" });
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return respond(413, { error: "payload_too_large" });
      }
      raw += decoder.decode(value, { stream: true });
    }
    raw += decoder.decode();
  } catch {
    return respond(400, { error: "invalid_body" });
  }

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return respond(400, { error: "invalid_body" });
  }
  const signup = signupSchema.safeParse(body);
  if (!signup.success) return respond(400, { error: "invalid_details" });

  try {
    const result = await deps.save(signup.data);
    if (result.error) {
      deps.log.error("early_access.save_failed");
      return respond(503, { error: "service_unavailable" });
    }
    if (!result.saved) return respond(409, { error: "request_conflict" });
    if (deps.welcome) {
      let welcome = "not_retried";
      if (result.created) {
        try {
          welcome = await deps.welcome(signup.data);
        } catch {
          deps.log.error("early_access.welcome_failed");
          welcome = "failed";
        }
      }
      return respond(200, { status: "saved", welcome });
    }
    return respond(200, { status: "saved" });
  } catch {
    deps.log.error("early_access.save_failed");
    return respond(503, { error: "service_unavailable" });
  }
}

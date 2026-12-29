import { handleEarlyAccess, type EarlyAccessDeps } from "./early-access.ts";

export async function handlePublicEarlyAccess(
  request: Request,
  allowedOrigin: string,
  deps: EarlyAccessDeps,
): Promise<Response> {
  const origin = request.headers.get("origin");
  if (!allowedOrigin || origin !== allowedOrigin) {
    return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: { "cache-control": "no-store", vary: "Origin" } });
  }
  const headers = {
    "access-control-allow-origin": allowedOrigin,
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "content-type",
    "cache-control": "no-store",
    vary: "Origin",
  };
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (request.method !== "POST") return Response.json({ error: "method_not_allowed" }, { status: 405, headers });
  const response = await handleEarlyAccess(request, deps);
  for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
  return response;
}

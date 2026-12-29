import { isSameOriginSubmission } from "../../../../lib/server/early-access.ts";
import { getBuyerContext, isResponse } from "../../../../lib/server/portal-access.ts";

export const dynamic = "force-dynamic";
const noStore = { "cache-control": "no-store" };

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginSubmission(request)) {
    return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: noStore });
  }
  try {
    const context = await getBuyerContext();
    if (isResponse(context)) return context;
    const { error } = await context.supabase.auth.signOut({ scope: "global" });
    if (error) return Response.json({ error: "session_signout_failed" }, { status: 503, headers: noStore });
    return Response.json({ signedOut: true }, { headers: noStore });
  } catch {
    return Response.json({ error: "service_unavailable" }, { status: 503, headers: noStore });
  }
}

import { handleQuote } from "../../../lib/server/checkout.ts";
import { getCheckoutDeps } from "../../../lib/server/deps.ts";
import { EnvError } from "../../../lib/server/env.ts";
import { createLogger } from "../../../lib/server/log.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  try {
    return await handleQuote(req, getCheckoutDeps());
  } catch (error) {
    createLogger("quote-api").error("quote.misconfigured", {
      problems: error instanceof EnvError ? error.problems : undefined,
    });
    return Response.json({ error: "service_unavailable" }, { status: 503 });
  }
}

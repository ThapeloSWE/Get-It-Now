import { handleCheckout } from "../../../../lib/server/checkout.ts";
import { getCheckoutDeps } from "../../../../lib/server/deps.ts";
import { EnvError } from "../../../../lib/server/env.ts";
import { createLogger } from "../../../../lib/server/log.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  try {
    return await handleCheckout(request, getCheckoutDeps());
  } catch (error) {
    createLogger("payment-initiate-api").error("payment.initiate_misconfigured", {
      problems: error instanceof EnvError ? error.problems : undefined,
    });
    return Response.json(
      { error: "service_unavailable" },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }
}

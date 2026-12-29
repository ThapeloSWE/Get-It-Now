import { dispatchOrder } from "../_shared/dispatch.ts";
import { corsHeaders, isUuid, jsonResponse, readJsonObject } from "../_shared/http.ts";
import { createAdminClient, getAuthenticatedUserId } from "../_shared/supabase.ts";

const statusByCode: Record<string, number> = {
  offer_not_found: 404,
  offer_not_active: 409,
  offer_expired: 409,
  order_unavailable: 409,
};

// Driver accepts or declines an offer: { "offer_id": "<uuid>", "decision": "accept" | "decline" }
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405);

  const body = await readJsonObject(req);
  if (!body) return jsonResponse({ error: "invalid_body" }, 400);
  if (!isUuid(body.offer_id)) return jsonResponse({ error: "invalid_offer_id" }, 400);
  if (body.decision !== "accept" && body.decision !== "decline") {
    return jsonResponse({ error: "invalid_decision" }, 400);
  }

  try {
    const admin = createAdminClient();
    const driverId = await getAuthenticatedUserId(admin, req);
    if (!driverId) return jsonResponse({ error: "unauthorized" }, 401);

    const { data, error } = await admin.rpc("respond_to_dispatch_offer", {
      p_offer_id: body.offer_id,
      p_driver_id: driverId,
      p_accept: body.decision === "accept",
    });
    if (error) throw new Error(error.message);

    const outcome = data as {
      ok: boolean;
      code?: string;
      decision?: string;
      order_id?: string;
    };

    // Declined or already-expired offers move straight to the next driver.
    let next: unknown = null;
    if (
      outcome.order_id &&
      ((outcome.ok && outcome.decision === "declined") || outcome.code === "offer_expired")
    ) {
      next = (await dispatchOrder(admin, outcome.order_id)).result;
    }

    if (!outcome.ok) {
      return jsonResponse(
        { error: outcome.code, next_dispatch: next },
        statusByCode[outcome.code ?? ""] ?? 400,
      );
    }
    return jsonResponse({ decision: outcome.decision, order_id: outcome.order_id, next_dispatch: next });
  } catch (err) {
    console.error("dispatch-respond failed", err);
    return jsonResponse({ error: "internal_error" }, 500);
  }
});

import { dispatchOrder } from "../_shared/dispatch.ts";
import { corsHeaders, isUuid, jsonResponse, readJsonObject } from "../_shared/http.ts";
import { createAdminClient, isValidInternalSecret } from "../_shared/supabase.ts";

// Internal entry point. Accepts:
//   { "order_id": "<uuid>" }             direct call
//   { "record": { "id": "<uuid>" } }     database webhook payload
//   { "sweep": true }                    expire overdue offers and advance all stalled orders
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405);
  if (!isValidInternalSecret(req)) return jsonResponse({ error: "unauthorized" }, 401);

  const body = await readJsonObject(req);
  if (!body) return jsonResponse({ error: "invalid_body" }, 400);

  try {
    const admin = createAdminClient();

    if (body.sweep === true) {
      const { data, error } = await admin.rpc("dispatch_sweep", { p_limit: 25 });
      if (error) throw new Error(error.message);

      const results: Record<string, string> = {};
      for (const orderId of (data ?? []) as string[]) {
        try {
          results[orderId] = (await dispatchOrder(admin, orderId)).result;
        } catch (err) {
          console.error("dispatch failed", orderId, err);
          results[orderId] = "error";
        }
      }
      return jsonResponse({ processed: Object.keys(results).length, results });
    }

    const record = body.record as Record<string, unknown> | undefined;
    const orderId = body.order_id ?? record?.id;
    if (!isUuid(orderId)) return jsonResponse({ error: "invalid_order_id" }, 400);

    return jsonResponse(await dispatchOrder(admin, orderId));
  } catch (err) {
    console.error("dispatch-order failed", err);
    return jsonResponse({ error: "internal_error" }, 500);
  }
});

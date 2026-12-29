import { corsHeaders, isUuid, jsonResponse, readJsonObject } from "../_shared/http.ts";
import { createAdminClient, getAuthenticatedUserId } from "../_shared/supabase.ts";

const statusByCode: Record<string, number> = {
  invalid_pin_format: 400,
  invalid_coordinates: 400,
  not_assigned: 403,
  already_completed: 409,
  order_not_completable: 409,
  payment_not_confirmed: 409,
  pin_unavailable: 409,
  pin_locked: 423,
  pin_expired: 410,
  outside_dropoff_radius: 422,
  invalid_pin: 401,
};

// Driver confirms drop-off:
//   { "order_id": "<uuid>", "pin": "1234", "latitude": -24.0, "longitude": 29.8 }
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405);

  const body = await readJsonObject(req);
  if (!body) return jsonResponse({ error: "invalid_body" }, 400);
  if (!isUuid(body.order_id)) return jsonResponse({ error: "invalid_order_id" }, 400);
  if (typeof body.pin !== "string" || !/^[0-9]{4}$/.test(body.pin)) {
    return jsonResponse({ error: "invalid_pin_format" }, 400);
  }
  if (typeof body.latitude !== "number" || typeof body.longitude !== "number") {
    return jsonResponse({ error: "invalid_coordinates" }, 400);
  }

  try {
    const admin = createAdminClient();
    const driverId = await getAuthenticatedUserId(admin, req);
    if (!driverId) return jsonResponse({ error: "unauthorized" }, 401);

    const { data, error } = await admin.rpc("complete_delivery_with_pin", {
      p_order_id: body.order_id,
      p_driver_id: driverId,
      p_pin: body.pin,
      p_latitude: body.latitude,
      p_longitude: body.longitude,
    });
    if (error) throw new Error(error.message);

    const outcome = data as {
      ok: boolean;
      code: string;
      attempts_remaining?: number;
    };

    if (!outcome.ok) {
      return jsonResponse(
        { error: outcome.code, attempts_remaining: outcome.attempts_remaining },
        statusByCode[outcome.code] ?? 400,
      );
    }
    return jsonResponse({ status: "completed", order_id: body.order_id });
  } catch (err) {
    console.error("verify-delivery-pin failed", err);
    return jsonResponse({ error: "internal_error" }, 500);
  }
});

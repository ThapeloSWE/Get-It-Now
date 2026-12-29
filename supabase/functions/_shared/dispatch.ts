import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { sendDispatchOfferPush } from "./push.ts";

export const OFFER_WINDOW_SECONDS = 120;
export const DISPATCH_RADIUS_M = 5000;
export const DISPATCH_FALLBACK_RADIUS_M = 10000;

export interface DispatchResult {
  result:
    | "offered"
    | "offer_active"
    | "no_drivers"
    | "not_dispatchable"
    | "order_not_found";
  offer_id?: string;
  driver_id?: string;
  expires_at?: string;
  status?: string;
}

// Offers the order to the next eligible driver. No pricing is read or changed.
export async function dispatchOrder(
  admin: SupabaseClient,
  orderId: string,
): Promise<DispatchResult> {
  const { data, error } = await admin.rpc("dispatch_next_driver", {
    p_order_id: orderId,
    p_offer_window_seconds: OFFER_WINDOW_SECONDS,
    p_radius_m: DISPATCH_RADIUS_M,
    p_fallback_radius_m: DISPATCH_FALLBACK_RADIUS_M,
  });
  if (error) throw new Error(`dispatch_next_driver failed: ${error.message}`);

  const result = data as DispatchResult;
  if (result.result === "offered" && result.offer_id && result.driver_id && result.expires_at) {
    // The offer is already committed; a push failure must not undo it.
    try {
      await sendDispatchOfferPush({
        driverId: result.driver_id,
        offerId: result.offer_id,
        orderId,
        expiresAt: result.expires_at,
      });
    } catch (pushError) {
      console.error("push failed", pushError);
    }
  }
  return result;
}

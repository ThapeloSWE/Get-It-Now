export type DeliveryVehicle = "walker" | "bicycle" | "e_bike" | "motorbike" | "car" | "bakkie" | "truck";
export type PayoutPlan = "weekly" | "48h";

import {
  BNPL_MINIMUM_MINOR,
  MINIMUM_BASKET_MINOR,
  PAYOUT_PLANS,
  SMALL_BASKET_SERVICE_FEE_MINOR,
} from "./constants.ts";
import { calculateLiveDeliveryFeeMinor } from "./payments/live-pricing.ts";

export { MINIMUM_BASKET_MINOR, BNPL_MINIMUM_MINOR };

export function calculateDeliveryFeeMinor(
  distanceM: number,
  vehicle: DeliveryVehicle,
  extraStoreCount = 0,
): number {
  return calculateLiveDeliveryFeeMinor(distanceM, vehicle, "standard_batch", extraStoreCount).deliveryMinor;
}

export function calculateBuyerServiceFeeMinor(itemsSubtotalMinor: number, plan: PayoutPlan = "weekly"): number {
  if (!Number.isSafeInteger(itemsSubtotalMinor) || itemsSubtotalMinor < 0) throw new Error("invalid_basket");
  return calculateShelfPriceMinor(itemsSubtotalMinor, plan) >= MINIMUM_BASKET_MINOR
    ? 0 : SMALL_BASKET_SERVICE_FEE_MINOR;
}

export function calculateShelfMarkupBps(plan: PayoutPlan): number {
  if (plan !== "weekly" && plan !== "48h") throw new Error("invalid_payout_plan");
  return PAYOUT_PLANS[plan].markupBps;
}

export function calculateShelfPriceMinor(inStorePriceMinor: number, plan: PayoutPlan): number {
  if (!Number.isSafeInteger(inStorePriceMinor) || inStorePriceMinor < 0) {
    throw new Error("invalid_in_store_price");
  }
  return inStorePriceMinor + Math.round(inStorePriceMinor * calculateShelfMarkupBps(plan) / 10000);
}

export function calculateVendorPayoutMinor(inStoreSubtotalMinor: number, plan: PayoutPlan): {
  inStoreSubtotalMinor: number;
  shelfMarkupMinor: number;
  vendorPayoutMinor: number;
  markupBps: number;
} {
  if (!Number.isInteger(inStoreSubtotalMinor) || inStoreSubtotalMinor < 0) throw new Error("invalid_in_store_subtotal");
  const markupBps = calculateShelfMarkupBps(plan);
  const shelfMarkupMinor = Math.round(inStoreSubtotalMinor * markupBps / 10000);
  return {
    inStoreSubtotalMinor,
    shelfMarkupMinor,
    vendorPayoutMinor: inStoreSubtotalMinor,
    markupBps,
  };
}

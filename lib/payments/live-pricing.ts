import {
  COURIER_SHARE_BPS,
  COURIER_SURCHARGES_MINOR,
  DISTANCE_FEE_MINOR_PER_KM,
  EXTRA_STORE_FEES_MINOR,
  LIVE_VEHICLE_BASE_FEES_MINOR,
} from "../constants.ts";

export type LiveVehicleClass =
  | "walker"
  | "bicycle"
  | "e_bike"
  | "motorbike"
  | "car"
  | "bakkie"
  | "truck";

export type CourierOption =
  | "standard_batch"
  | "priority_express"
  | "heavy_bulk"
  | "hub_retainer"
  | "p2p_errand"
  | "heading_home";

export { LIVE_VEHICLE_BASE_FEES_MINOR };

export function tieredDistanceFeeMinor(distanceM: number, _vehicleClass: LiveVehicleClass = "bicycle"): number {
  if (!Number.isSafeInteger(distanceM) || distanceM < 0 || distanceM > 200000) {
    throw new Error("invalid_delivery_distance");
  }
  return Math.ceil(distanceM / 1000) * DISTANCE_FEE_MINOR_PER_KM;
}

export function calculateLiveDeliveryFeeMinor(
  distanceM: number,
  vehicleClass: LiveVehicleClass,
  courierOption: CourierOption = "standard_batch",
  extraStops = 0,
): { vehicleBaseMinor: number; distanceMinor: number; courierSurchargeMinor: number; extraStopMinor: number; deliveryMinor: number } {
  if (!Number.isSafeInteger(extraStops) || extraStops < 0 || extraStops > 50) {
    throw new Error("invalid_extra_stops");
  }
  const vehicleBaseMinor = LIVE_VEHICLE_BASE_FEES_MINOR[vehicleClass];
  if (!Number.isSafeInteger(vehicleBaseMinor)) throw new Error("invalid_vehicle_class");
  const distanceMinor = tieredDistanceFeeMinor(distanceM, vehicleClass);
  const courierSurchargeMinor = courierOption === "priority_express"
    ? COURIER_SURCHARGES_MINOR.priority_express
    : courierOption === "heavy_bulk"
      ? COURIER_SURCHARGES_MINOR.heavy_bulk
      : 0;
  const extraStopMinor = extraStops * EXTRA_STORE_FEES_MINOR[vehicleClass];
  return {
    vehicleBaseMinor,
    distanceMinor,
    courierSurchargeMinor,
    extraStopMinor,
    deliveryMinor: vehicleBaseMinor + distanceMinor + courierSurchargeMinor + extraStopMinor,
  };
}

export function calculateCourierSplitMinor(deliveryFeeMinor: number): {
  platformDeliveryFeeMinor: number;
  courierPayoutMinor: number;
} {
  if (!Number.isSafeInteger(deliveryFeeMinor) || deliveryFeeMinor < 0) {
    throw new Error("invalid_delivery_fee");
  }
  const platformDeliveryFeeMinor = Math.round(deliveryFeeMinor * (10000 - COURIER_SHARE_BPS) / 10000);
  return {
    platformDeliveryFeeMinor,
    courierPayoutMinor: deliveryFeeMinor - platformDeliveryFeeMinor,
  };
}

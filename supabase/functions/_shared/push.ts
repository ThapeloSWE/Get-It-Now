export interface DispatchOfferPush {
  driverId: string;
  offerId: string;
  orderId: string;
  expiresAt: string;
}

// Simulated push delivery. Replace the body with Web Push once driver
// push subscriptions are stored; the call site and payload stay the same.
export function sendDispatchOfferPush(push: DispatchOfferPush): Promise<void> {
  console.log(
    JSON.stringify({
      event: "push.simulated",
      type: "dispatch_offer",
      driverId: push.driverId,
      offerId: push.offerId,
      orderId: push.orderId,
      expiresAt: push.expiresAt,
      title: "New delivery offer",
      body: "Respond within 120 seconds",
    }),
  );
  return Promise.resolve();
}

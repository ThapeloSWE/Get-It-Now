# Live Payments and 144-Control Execution Checklist

## Live payment and wallet code

- [x] Add production-only platform mode gates and the idempotent `20261202000000_live_payments_and_remove_demo.sql` migration.
- [x] Add payment transaction, wallet ledger, wallet debit, and idempotent escrow confirmation schema/RPCs.
- [x] Add authenticated checkout initiation, payment verification, signed webhooks, and checkout return handling.
- [x] Enforce server-priced minimum basket, small-order fee, pay-by-bank fee, card minimum, and wallet split rules.
- [x] Add wallet credit RPC for approved refunds, adjustments, and referral credits; retain append-only ledger math.
- [x] Keep physical cash payment and simulated payment approval paths disabled.

## Payouts and master admin

- [x] Add payout request fee breakdowns, balance reservation, payout/disbursement schema, duplicate-fulfillment guards, and audit records.
- [x] Add protected Discovery EFT CSV export and settlement confirmation.
- [x] Add fail-closed Ozow and Stitch payout adapters with provider status refresh and persisted provider references.
- [x] Add audited admin overview, vendor, driver, escrow, transfer, dispute/POPIA, and audit APIs with master-admin + AAL2 checks.
- [x] Wire platform mode, zone/rate configuration, surge caps, checkout/payout fees, emergency banner, and featured vendor controls.
- [x] Wire vendor approval/status/type, Pro badge, commission, listing moderation, and payout holds.
- [x] Wire driver verification, suspension/holds, cashout decisions, incident resolution, and dispatch reassignment.
- [x] Wire escrow inspection and guarded order/booking release, wallet refunds, dispute decisions, reviews, wallet/referral credits, and POPIA export/deletion queue controls.
- [x] Add admin RLS integrity and provider-configuration readiness views without exposing secrets.
- [x] Preserve the six responsive admin tabs, chat dispute inspection, and the existing shared chat drawer.

## Portal, messaging, and responsive verification

- [x] Preserve the previously verified vendor, buyer, and driver portal flows and checkout return behavior.
- [x] Add private order/booking chat APIs, RLS/realtime migration, consent-gated WhatsApp fallback, and shared portal drawer.
- [x] Keep the production viewport and route checks previously verified at 390px and 1280px; public routes return 200 and authenticated portals redirect to login.
- [x] Recheck production route statuses after the latest admin changes: `/`, `/stores`, `/stores/example`, `/cart`, and `/checkout` return 200; `/account`, `/vendor`, `/driver`, and `/admin` return 307.
- [x] Run `npm run typecheck`.
- [x] Run `npm test` (58/58 passing).
- [x] Run `npm run build`.
- [x] Stop the production server cleanly.

## Deployment and live-provider verification

- [ ] Apply `20261201000000_unified_144_control_suites.sql`, `20261202000000_live_payments_and_remove_demo.sql`, and `20261203000000_master_admin_payments_and_chat.sql` through the Supabase SQL Editor or `npx supabase db push`, then validate the migrations, RLS, RPCs, and Realtime against the target database.

Database migrations were not applied because this environment has no Supabase CLI/database connection. No real payout or payment was initiated because provider credentials and an authenticated production test account were unavailable. The payout adapters have mocked-response unit tests only; validate provider contracts and credentials with Ozow/Stitch before enabling live payouts. The Stitch adapter uses its documented `DEFAULT`/`INSTANT` disbursement types; the requested RPP mode is not represented by that schema and is not claimed as supported. The integrated browser did not connect for a post-change authenticated admin viewport session; prior 390px/1280px viewport checks remain recorded above.

## Local live preview and multi-node release — 2026-12-17

- [x] Remove platform-mode network checks from page/API middleware routing; default platform-mode reads to `PRODUCTION_LIVE`.
- [x] Configure local `PLATFORM_MODE` and `NEXT_PUBLIC_PLATFORM_MODE` as `PRODUCTION_LIVE`.
- [x] Add multi-node cart route summary and tiered buyer-fee breakdown, town storefront selection, and vendor paid-order realtime alert.
- [x] Add authenticated browser Web Push subscription persistence and realtime in-app notification toast UI.
- [x] Add five-tier fleet, R1-under-R50 buyer fee, same-district multi-vendor quote, cancellation payout voiding, and notification subscriptions migration.
- [x] Add cancelled-order exclusion to payout CSV export and focused regression test.
- [x] `npm run typecheck` — passed.
- [x] `npm test` — 63/63 passed.
- [x] `npm run build` — passed.
- [x] Applied `20261217000000_final_go_live_5tier_sub50_and_push_only.sql` to linked Supabase project `qeptcyaiknbplwctkwob`.
- [x] Verify hosted platform mode is `PRODUCTION_LIVE` and local `/`, `/stores`, `/checkout`, `/vendor`, and `/driver` all return HTTP 200 without a platform-not-live message.

Web Push delivery still requires production VAPID public/private keys and a sender configured to deliver to saved subscriptions. The local UI and subscription storage are implemented; no delivery provider or keypair was provisioned during this task.

## Client runtime and checkout follow-up

- [x] Confirm `NotificationToastProvider` has `"use client"` at line 1 and its named export matches the named layout import.
- [x] Clear stale `.next` artifacts and produce a clean production build; fresh browser runs no longer report the reported Webpack `TypeError`.
- [x] Share the numbered pickup-node timeline and buyer-fee calculator between cart and checkout; carry the multi-stop count into both quote and payment requests and reject routes above 3 vendor stops.
- [x] Show vendor payout as 100% of the vendor base-price subtotal in the paid-order alert.
- [x] `npm run typecheck` — passed.
- [x] `npm test` — 63/63 passed.
- [x] `npm run build` — passed.
- [x] Confirm remote migration `20261217000000` is applied and hosted `system_config.platform_mode` is `PRODUCTION_LIVE`.
- [x] Verify `/`, `/stores`, `/checkout`, `/vendor`, and `/driver` return HTTP 200 and render in headless Chrome without the reported client runtime error.
- [x] Start the production server at `http://127.0.0.1:3000`.

Web Push delivery remains unconfigured: neither VAPID key is present locally, and the repository has subscription persistence but no server-side Web Push sender. Realtime in-app alerts and the vendor audio chime work when the app is open.

## Final production delta — 2026-12-12

- [x] Added idempotent payout/BNPL reconciliation migration `20261206000000_payout_tier_commissions_and_bnpl_100.sql`.
- [x] Added the final iKhokha and 6-tier fleet migration `20261212000000_ikhokha_6tier_fleet_and_courier_commission.sql`.
- [x] Updated `quote_cart` with foot-walker, bicycle/e-bike, motorbike, car, bakkie, and truck pricing.
- [x] Added 20% platform courier commission and 80% courier payout calculations.
- [x] Added required-vehicle-tier catalog fields and fail-closed cart escalation.
- [x] Added Bakkie and Truck driver portal selections plus catalog vehicle-tier controls.
- [x] Added iKhokha checkout adapter, signed intent requests, HMAC webhook, server status confirmation, and exact order-amount verification.
- [x] Added fail-closed BNPL environment and R100.00 minimum gating.
- [x] Added R50.00 basket, 6-tier vehicle, BNPL, courier split, and iKhokha HMAC unit assertions.
- [x] Run `npm run typecheck` — exit code 0.
- [x] Run `npm test` — 62/62 passing.
- [x] Run `npm run build` — exit code 0.
- [x] Completed the final `20261212000000` migration system-config reconciliation.
- [x] Reconciled `live-pricing.ts`, driver settings, driver vehicles, and admin checkout controls.
- [x] Removed legacy vehicle classes and superseded customer checkout fee references from reconciliation surfaces.
- [x] Added iKhokha launch variables to `.env.example`.
- [x] Re-ran `npm run typecheck` — exit code 0.
- [x] Re-ran `npm test` — 62/62 passing.
- [x] Re-ran `npm run build` — exit code 0.

## External production gates still requiring credentials/access

- [ ] Inject live `IKHOKHA_APP_ID` and `IKHOKHA_APP_SECRET` in the production dashboard.
- [x] Push the Supabase migrations to the target production database; verified all local migrations are recorded remotely.
- [ ] Complete one live R50.00 Jane Furse smoke order and verify payment, escrow, courier split, and dispatch.

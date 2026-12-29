# Marketplace demo on Vercel

The interactive demo is available at `/demo` independently of the platform
mode. It uses fictional vendors and simulated orders; it does not collect
payments, send orders, access Supabase, or dispatch drivers. Cart and simulated
orders last only for the current page session. The Payouts tab simulates
vendor-specific item subtotals, 10% daily or 5% biweekly commissions and PIN
handoff unlocking. Switching tiers recalculates the examples in the current
session; it does not change vendor settings or schedule or send a payment.
Delivery fees are excluded from vendor amounts.

The root route is controlled by Supabase `system_config.platform_mode`, not by
the retired `DEMO_MODE` environment variable. See
[deployment checklist](../deployment-checklist.md) for setup. Do not present
the demo as a live marketplace.

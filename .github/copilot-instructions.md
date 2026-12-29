# Get It Now — VS Code Copilot Global Rules

## Ownership & Project Identity
- Platform: **Get It Now** (`getitnow.org.za`), 100% owned by Thapelo Stevens Matlou (**Stevens Daystar Industries (Pty) Ltd**).
- Primary Launch Node: Jane Furse / Sekhukhune District, Limpopo. Commercial Launch Target: **29 November 2026**.
- Stack: Next.js 14 (App Router), React, TypeScript, Tailwind CSS, Shadcn UI, Supabase (PostgreSQL + PostGIS), Vercel.

## Strict UI & Brand Palette
- Use ONLY **Vanta Black** (`#09090B` / `#18181B`), **Stark White** (`#FFFFFF` / `#F7F7F7`), and **Kinetic Red** (`#B91C1C` / `#FF5964`).
- NEVER introduce green accents or unapproved brand colors.
- Design mobile-first (390px viewport baseline) with zero horizontal overflow and low-data performance for entry-level Android devices.

## Architecture & Business Logic Guardrails
- **Master Switch:** Root routing and transactional APIs (`/api/checkout`, `/api/orders`, `/api/payouts`) MUST remain live by default and fail closed (`503`) if not in `PRODUCTION_LIVE`.
- **Commission & Escrow Splits:**
  - `DAILY_10`: 10% platform commission, 90% vendor payout.
  - `BIWEEKLY_5`: 5% platform commission, 95% vendor payout.
  - Delivery fees are calculated via PostGIS distance and **100% excluded** from vendor commission splits.
- **Security & Handover:** Enforce Supabase Row-Level Security (RLS) on every table, require MFA (`aal2`) + `master_admin` role for admin controls, and verify order completion via customer PIN handoff.

## Mandatory Verification Gate
Before concluding any code change, run and pass:
1. `npm run typecheck`
2. `npm test`
3. `npm run build`
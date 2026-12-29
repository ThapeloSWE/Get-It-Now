# Early access deployment

## Local development

Run `npm run dev` and open `http://localhost:3000`. If the Supabase URL or
anonymous key is missing, the root shows a clearly labelled local countdown
preview with registration disabled. This preview is available only in
development; production still requires the configured backend and fails closed.

To connect real lead capture, copy `.env.example` to `.env.local` and set
`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and
`SUPABASE_SERVICE_ROLE_KEY` from the intended Supabase project. Apply the
countdown migrations before testing. Restart the development server after
editing environment variables. Add `MAPBOX_ACCESS_TOKEN` for checkout and quote
features; they remain unavailable if it is missing. Never commit `.env.local`
or share the service-role key. Production environment requirements are listed
in the deployment checklist.

The Next.js root now serves the countdown when `system_config.platform_mode` is
`PRODUCTION_LIVE`. A database
read failure returns an error rather than showing the live marketplace. The
interactive, fictional marketplace is at `/demo`. See
[deployment checklist](../deployment-checklist.md) for deployment steps.

The older root `index.html` is a separate legacy GitHub Pages site; it is not the
Next.js route. Its Edge Function still uses `save_early_access_signup`, which
the new migration redirects to `early_access_leads`, but it does not trigger
the new WhatsApp adapter. Retire that deployment after migrating the domain.
The original `early_access_signups` table is retained as a historical copy;
apply retention and deletion procedures to both tables.

The API requires a same-origin JSON request. This prevents cross-origin browser
form abuse, not scripted spam: clients can forge headers and direct public
Supabase inserts bypass the API. Configure effective abuse prevention at both
the Vercel and Supabase entry points before publishing. The public insert grant
is present because it is explicitly required; it also bypasses API validation,
consent verification and WhatsApp triggering. Restrict or remove it if product
requirements permit.

The WhatsApp integration is a placeholder for an approved provider endpoint
accepting JSON `{ phone, role, name }` and bearer authentication, not a confirmed
ManyChat API contract. It attempts delivery once for a newly saved lead and
reports whether the endpoint accepted it. This is not a delivery confirmation:
failed or interrupted attempts are not queued or retried, and replayed
registrations do not send again. Configure a durable outbox and provider
idempotency before relying on guaranteed welcome delivery. Never log lead data.

The mode switch controls only the root page. Existing marketplace routes and
APIs are not globally disabled in countdown mode; secure and verify those
surfaces before making the application public.

The admin control center is at `/admin` and requires an authenticated user whose
trusted `app_metadata.role` is `master_admin` with an AAL2 session. The matching
database policies protect platform-mode updates and the lead-count RPC even if
the route is bypassed. Test both authorized and non-admin/MFA-incomplete
sessions after applying `20261123000000_admin_controls.sql`.

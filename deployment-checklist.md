# Early access deployment checklist

1. Back up the target Supabase database; review and apply migrations in order,
   including `20261112180000_early_access.sql` and
   `20261113000000_countdown_init.sql` and `20261123000000_admin_controls.sql`.
   Confirm existing leads were copied, only AAL2 master admins can read lead
   aggregates/update the mode, and the singleton mode is `PRODUCTION_LIVE`.
   Sign in with an enrolled master-admin MFA account and verify `/admin` before
   using its platform switch.
2. Set Vercel Production environment variables `NEXT_PUBLIC_SUPABASE_URL`,
   `NEXT_PUBLIC_SUPABASE_ANON_KEY` and server-only `SUPABASE_SERVICE_ROLE_KEY`
   and `MAPBOX_ACCESS_TOKEN` (the existing startup check requires Mapbox even
   for countdown mode).
   Set server-only `WHATSAPP_WEBHOOK_URL` and `WHATSAPP_WEBHOOK_TOKEN` only for
   an approved HTTPS adapter implementing the contract in
   [early access deployment](docs/early-access-deployment.md). Verify provider
   consent, template approval, phone format and end-to-end delivery.
3. Configure rate limiting / abuse prevention for the Vercel API **and** direct
   Supabase public inserts. Same-origin checks are not a rate limiter. Publish a
   privacy notice and establish consent, retention, access and deletion processes.
4. From this project directory, authenticate and link it; replace `get-it-now`
   below with the actual Vercel project name. The first deployment of a new
   Vercel project can be production.

   ```powershell
   npx vercel login
   npx vercel link
   npx vercel --prod
   npx vercel domains add getitnow.org.za get-it-now
   npx vercel domains add www.getitnow.org.za get-it-now
   npx vercel domains verify getitnow.org.za --project get-it-now
   npx vercel domains verify www.getitnow.org.za --project get-it-now
   ```

5. In the authoritative DNS provider, add the records shown by those verify
   commands (or Vercel Project Settings > Domains). Vercel assigns
   project-specific targets, so confirm rather than blindly copying defaults:

   | Type | Host | Value |
   | --- | --- | --- |
   | A | `@` | Apex IPv4 returned by Vercel (commonly `76.76.21.21`) |
   | CNAME | `www` | Exact project-specific target returned by Vercel |

   Remove conflicting old A/AAAA/CNAME records after checking their impact. If
   using Vercel nameservers, use `npx vercel dns add getitnow.org.za '@' A <IP>`
   and `npx vercel dns add getitnow.org.za www CNAME <TARGET>`; otherwise use the
   DNS provider's dashboard. Configure the preferred apex/`www` redirect in
   Vercel's domain settings.
6. Repeat both `vercel domains verify` commands; run `npx vercel certs list`.
   Vercel provisions SSL automatically once DNS and ownership are valid and
   redirects HTTP to HTTPS. Verify with `curl.exe -I http://getitnow.org.za` and
   `curl.exe -I https://getitnow.org.za` after propagation.
7. Test a real signup for each role on the deployed domain, verify the rows in
   Supabase and the WhatsApp provider, and test error/offline states and `/demo`.
   Confirm the 29 November 00:00 SAST target against the 19 November soft launch.
   The master-admin 2FA control center, pre-flight purge, and safe commercial
   go-live are not implemented by this countdown deployment; do not flip
   `PRODUCTION_LIVE` until those and the rest of the PRP are ready.

Vercel references: [custom domains](https://vercel.com/docs/domains/set-up-custom-domain),
[SSL](https://vercel.com/docs/domains/working-with-ssl).

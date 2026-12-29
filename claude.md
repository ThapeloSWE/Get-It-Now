# Global Project Rules: Get IT Platform
- **Tech Stack:** Next.js (App Router), Supabase (Auth, Postgres, Edge Functions, Storage), PostGIS, TailwindCSS.
- **Design Philosophy:** Mobile-first Progressive Web App (PWA). UI must be extremely lightweight.
- **Network Resilience:** Aggressively cache data locally. Assume users are on unstable 3G networks. 
- **Security:** Strict Supabase Row Level Security (RLS) policies.
- **Payments:** 100% digital via Ozow/Stitch/iKhokha. No cash or cash-on-arrival options.
- **Naming Standards:** Use camelCase for variables, PascalCase for React components. Strictly type all database schemas using TypeScript.
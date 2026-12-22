# Helett Enterprises: Shipments and QC

React + Vite PWA on Supabase (Postgres, Auth, Realtime, Storage). Online only.

## Set up
1. Create a Supabase project.
2. SQL editor: run `supabase/schema.sql`, then every `supabase/patch_*.sql` in number order, then `supabase/seed_sku_map.sql`. Do not run `schema.sql` again on a database that is already set up: it puts older versions of functions and read rules back.
3. Fill `fnsku` (and `sku`) in the `sku_map` table from the SKU-ASIN-FNSKU sheet (Table Editor > Import CSV).
4. Authentication > Users: add one user per person. Then add their profile row (see end of `schema.sql`) with role `inventory`, `qc`, `wm`, `finance`, `marketplace` or `ceo`. Turn off **Allow new users to sign up** (Authentication > Sign In / Providers).
5. Copy `.env.example` to `.env`, set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
6. `npm install`, `npm run dev` (or `npm run build` and host `dist/` on HTTPS; camera scanning needs HTTPS).

## Migrate old data
```
OLD_API_URL=... SUPABASE_URL=... SUPABASE_SERVICE_KEY=... node scripts/migrate-from-sheet.mjs          # dry run
OLD_API_URL=... SUPABASE_URL=... SUPABASE_SERVICE_KEY=... node scripts/migrate-from-sheet.mjs --commit
```
Rotate the service key afterwards.

# Deployment

Deploys run through **Vercel's Git integration** — push/merge to `main` and
Vercel builds and deploys with `npm run build`. That runs
`prisma generate && next build`, and only **after a successful build** the
`postbuild` script applies pending migrations (`prisma migrate deploy`) using the
`DATABASE_URL` set in the Vercel project. A failed build therefore leaves the
database untouched and the current deployment serving.

Migrations that drop or rename columns (for example the money → cents one) are
still not backward-compatible with the deployment that is live during the
promotion. Prefer expand/contract for those: ship the new columns and backfill,
deploy code that reads them, and drop the old columns in a later release.
Additive migrations need no special handling. Rollback = re-promote the previous
deployment in Vercel (and reverse the migration by hand if it was destructive).

Migrations can also be applied by hand with `npm run db:migrate` (or
`npx prisma migrate deploy`) against a direct/unpooled URL.

## One-time setup

Add these in **Vercel → project → Settings → Environment Variables**, scope
**Production** (also add to **Preview** if you rely on PR preview deployments):

| Variable | Value |
|---|---|
| `SESSION_SECRET` | `openssl rand -base64 32` — app refuses to boot in production without it |
| `CRON_SECRET` | `openssl rand -base64 32` — required by `/api/cron/recurring` |
| `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` | `openssl rand -base64 32` |

`DATABASE_URL` is already configured. It must be reachable for DDL during the
`postbuild` step. If it points at a transaction-mode pooler that rejects
`prisma migrate deploy` (e.g. Supabase :6543), either use the direct/session URL
for the build environment, or apply migrations by hand
(`DATABASE_URL=<direct url> npm run db:migrate`) and remove the `postbuild`
script so deploys do not fail on DDL.

## Go live

1. Add the three variables above in Vercel.
2. Merge to `main`. Vercel builds → applies migrations in `postbuild` → deploys.
3. If `SESSION_SECRET` changed, everyone is signed out once and logs back in
   with their existing PIN.

## After go-live

- Confirm the daily cron appears under **Settings → Cron Jobs**.
- For lower latency, make the runtime `DATABASE_URL` a **pooled** endpoint
  (Neon `-pooler`, Accelerate, etc.).

## Forgotten PINs

PINs are scrypt hashes — there is no way to read one back, for anyone. Recovery
is flatmate-to-flatmate, which works because we all live here:

1. Any logged-in member opens **Settings → "Flatmate forgot their PIN?"** and
   resets the person who is locked out.
2. The app shows a one-time 6-digit temp PIN. It is shown **once** and is not
   recoverable — read it out there and then.
3. The reset signs that member out of every device and clears any lockout.
4. They log in with the temp PIN and land on `/set-pin`, which is the only page
   they can reach until they choose a new PIN.

If **nobody** can log in, there is no flatmate to ask, so reset from a machine
that has `DATABASE_URL`:

```
npm run reset-pin -- Cliford     # or: npm run reset-pin -- 0   (member order)
npm run reset-pin -- all         # everyone at once (fresh start)
```

Go through `npm run` rather than `npx tsx` directly — the npm script loads `.env`.

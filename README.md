# WG App

Cleaning rota, shared costs, shopping, calendar, house rules and a group chat
for a shared flat. Next.js 16 (App Router, Turbopack) + Prisma/PostgreSQL +
Tailwind.

## Local development

```bash
npm install

# 1. Start a local Postgres (Prisma's local dev server). Keep it running.
#    Copy the raw postgres://…:51214/... URL it prints into .env, and change
#    connection_limit=10 to connection_limit=1 (the local server shares
#    prepared statements between connections, so a pool fails with
#    `prepared statement "s0" already exists`).
npx prisma dev start default

# 2. Create .env with at least DATABASE_URL (see .env.example) and apply
#    migrations + seed data:
npm run db:migrate
npx prisma db seed

# 3. Run the app
npm run dev
```

Open http://localhost:3000. The seed creates four flatmates with PINs
`1111` / `2222` / `3333` / `4444`.

`SESSION_SECRET` is optional in development (there is a fixed dev fallback) but
is required in production. The web-push/VAPID keys are optional; without them
notifications still land in the in-app inbox.

To stop the local database: `npx prisma dev stop default`.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Next dev server |
| `npm run build` | `prisma generate` + `next build`; migrations run in `postbuild` |
| `npm run db:migrate` | Apply pending Prisma migrations |
| `npm test` | Unit tests for money, balances, the cleaning planner and dates |
| `npm run lint` | ESLint |
| `npm run reset-pin -- <name, order or all>` | PIN recovery (see docs/DEPLOYMENT.md) |

Deployment and PIN recovery are documented in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

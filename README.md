# Vote Arena

Competition voting platform. The repository is being built in stages.

## Current structure

- `index.html` — responsive public landing page.
- `database/schema.sql` — Cloudflare D1 schema.
- `worker/src/index.js` — initial public API (health, competitions, protected results).
- `wrangler.toml` — Cloudflare Worker and D1 binding configuration.

## Backend setup (Cloudflare)

1. Create a D1 database named `vote-arena-db`.
2. Run `database/schema.sql` against that D1 database.
3. Copy the database ID into `wrangler.toml`, replacing `REPLACE_WITH_D1_DATABASE_ID`.
4. Set `ALLOWED_ORIGINS` to the deployed website origin before production use.
5. Deploy from the repository root with `npx wrangler deploy`.

Do not deploy until the D1 database ID has been configured. Do not put API keys, admin passwords, or payment secrets in this repository.

## Important voting rules

- Public competition APIs never return live vote totals.
- Results are only returned after an administrator changes a competition to `published` and sets `results_published_at`.
- Free votes are limited by a database uniqueness constraint to one verified voter per category per competition.
- Paid votes must only be recorded after server-side payment-provider verification. A browser request must never be trusted to mark a payment as successful.

## Planned next stages

1. Admin authentication and competition management.
2. Voter email verification and free-vote endpoint.
3. Paystack checkout and verified webhook processing.
4. Deployment, testing, and admin dashboard.

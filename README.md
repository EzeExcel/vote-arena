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

## Confirmed voting rules

- **Free voting:** one free vote per verified voter in every category of a competition. A voter may cast one free vote in Category A and another in Category B.
- **Paid voting:** a separate voting option/session. A voter can buy multiple votes for a contestant; there is no application-level lifetime cap on paid vote quantity. Each paid batch must have its own unique payment reference.
- **Payment verification:** paid votes are credited only after the server verifies the payment directly with the payment provider and safely processes its webhook. The browser cannot declare a payment successful.
- **Hidden results:** public APIs do not expose live vote totals. Results are available only after the competition is closed and an administrator explicitly publishes them.
- **Competition creation:** restricted to authenticated platform administrators.

## Planned next stages

1. Admin authentication and competition management.
2. Voter email verification and free-vote endpoint.
3. Separate paid-vote checkout and verified Paystack webhook processing.
4. Deployment, testing, and admin dashboard.

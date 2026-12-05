# Vote Arena

Competition voting platform. The repository is being built in stages.

## Current structure

- `index.html` — responsive public landing page.
- `admin.html` — administrator sign-in and competition management dashboard.
- `database/schema.sql` — Cloudflare D1 schema.
- `worker/src/index.js` — API, administrator authentication, competition/category/contestant management and protected results.
- `wrangler.toml` — Cloudflare Worker and D1 binding configuration.

## Backend setup (Cloudflare)

1. Create a D1 database named `vote-arena-db`.
2. Run `database/schema.sql` against that D1 database.
3. Copy the database ID into `wrangler.toml`, replacing `REPLACE_WITH_D1_DATABASE_ID`.
4. Deploy the Worker from the repository root with `npx wrangler deploy`.
5. Set the Worker secret `SESSION_SECRET` to a long random value (at least 32 characters).
6. Set the Worker secret `ADMIN_BOOTSTRAP_SECRET` to a different, long, one-time setup value.
7. Set `ALLOWED_ORIGINS` to the exact HTTPS origin(s) serving the website and admin dashboard.
8. Open `admin.html`, enter the deployed Worker URL, and sign in after creating the first admin.

Do not put API keys, admin passwords, bootstrap secrets or payment secrets in this repository. Keep bootstrap secret private and remove/rotate it after the first administrator has been created.

## Initial administrator

The first administrator is created once through `POST /api/admin/bootstrap` with JSON fields `bootstrap_secret`, `email`, and `password`. The password must be at least 12 characters. This endpoint refuses to create another administrator once one exists. Do not expose the bootstrap secret in frontend code or share it in chat.

Administrator sign-in is `POST /api/admin/login`. It returns an eight-hour signed bearer token. The admin dashboard keeps the token in the current browser tab session and provides a sign-out control.

## Confirmed voting rules

- **Free voting:** one free vote per verified voter in every category of a competition.
- **Paid voting:** a separate voting option/session. A voter can purchase multiple votes for a contestant; there is no application-level lifetime cap on paid vote quantity. Each paid batch must have its own unique payment reference.
- **Payment verification:** paid votes are credited only after the server verifies the payment directly with the payment provider and safely processes its webhook. The browser cannot declare a payment successful.
- **Hidden results:** public APIs do not expose live vote totals. Results are available only after voting is closed and an administrator explicitly publishes them.
- **Competition creation:** restricted to authenticated platform administrators.

## Current admin API

- `POST /api/admin/bootstrap` — one-time initial admin creation.
- `POST /api/admin/login` — admin sign-in.
- `GET /api/admin/competitions` — list competitions.
- `POST /api/admin/competitions` — create a draft competition.
- `GET /api/admin/competitions/:id/categories` — list categories for a competition.
- `POST /api/admin/competitions/:id/categories` — add a category.
- `POST /api/admin/competitions/:id/contestants` — add a contestant.
- `PATCH /api/admin/competitions/:id/status` — update competition status; results cannot be published before voting is closed.

## Planned next stages

1. Voter email verification and free-vote endpoint.
2. Separate paid-vote checkout and verified Paystack webhook processing.
3. Admin hardening, deployment, testing and public competition/voting screens.

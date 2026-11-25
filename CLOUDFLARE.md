# Umami on Cloudflare Workers

This branch (`cloudflare`, based on Umami v3.5.0, with `next` raised from 16.4.2 to 16.4.6 for its security advisories) runs Umami as a single Worker, built with
OpenNext. Postgres is reached through Hyperdrive. ClickHouse, Kafka and Redis are not used.

It is served at `https://analytics.adrianosouzacosta.com.br`, behind Cloudflare Access.

## What changed compared with upstream

| File | Why |
|---|---|
| `src/lib/prisma.ts` | On Workers, one Prisma client per request through the `HYPERDRIVE` binding (a socket cannot be reused across requests). Outside Workers it behaves as upstream. |
| `prisma/schema.prisma` | `runtime = "cloudflare"` (Workers cannot compile wasm at runtime) and `compilerBuild = "small"` (smaller bundle). |
| `src/lib/detect.ts` | On Workers, private and loopback addresses are recognised with `ipaddr.js` (`is-localhost-ip` probes public addresses with a UDP bind that never settles there, which left every real event hanging), and the MaxMind lookup is skipped (no filesystem). |
| `cloudflare/worker.ts` | Sets the `cf-*` location headers Umami reads from `request.cf`, replacing any a client sent. Rate limits sign-in (`/api/auth/login`, `/api/2fa/verify`) to 10 attempts per IP per minute. |
| `next.config.ts` | When `CLOUDFLARE_BUILD` is set: leaves build tools and unused engines out of file tracing, keeps `@prisma/adapter-pg` external (so `pg` gets its Workers socket) and leaves the Prisma `.wasm?module` import for Wrangler to bundle. |
| `open-next.config.ts` | Builds with webpack. Turbopack copies the Prisma client into every route (38 MB), and the Worker then exceeds the startup CPU limit; webpack shares it (16 MB, about 310 ms startup). |
| `wrangler.jsonc` | Custom domain only (workers.dev and preview URLs off, so Access cannot be bypassed), placement next to the database (`aws:us-east-1`), the sign-in rate limiter, `CLIENT_IP_HEADER=cf-connecting-ip` (Umami otherwise trusts a client-sent `True-Client-IP` first), logs and traces. |
| `package.json` (`build:cf`, `preview:cf`, `deploy:cf`) | Build and deploy scripts. |

The gzipped bundle is about 4.1 MB, so the Workers Paid plan is required (Free allows 3 MB).

## Local run

```bash
docker run -d --name umami-cf-pg -e POSTGRES_USER=umami -e POSTGRES_PASSWORD=umami -e POSTGRES_DB=umami -p 127.0.0.1:25432:5432 postgres:17-alpine
```

`.env` and `.dev.vars` need `DATABASE_URL` and `APP_SECRET`. Then:

```bash
npx pnpm@12.3.4 install
npx pnpm@12.3.4 run db:migrate
npx pnpm@12.3.4 run build:cf
CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE=postgresql://umami:umami@127.0.0.1:25432/umami npx wrangler dev
```

The default login is `admin` / `umami`, and Umami asks you to change it on first sign-in.

## Deploy

1. Create a Postgres database. For example, create a PlanetScale Postgres database from the
   Cloudflare dashboard (Workers → Hyperdrive), which also creates the Hyperdrive configuration.
   Any Postgres works with `wrangler hyperdrive create umami --connection-string=...`.
2. Put the Hyperdrive id into `wrangler.jsonc` in place of the placeholder.
3. Apply migrations from your machine against the direct database URL:
   `DATABASE_URL=postgresql://... npx pnpm@12.3.4 run db:migrate`
4. Move `.env` out of the project while building: OpenNext copies every `.env*` file into the
   Worker bundle. `prisma generate` still needs a `DATABASE_URL`, so pass a placeholder:
   `DATABASE_URL=postgresql://build:build@localhost:5432/build npx pnpm@12.3.4 run build:cf`
5. Deploy with the secrets in a JSON file (`{"DATABASE_URL": "postgresql://hyperdrive.invalid/postgres", "APP_SECRET": "..."}`).
   `DATABASE_URL` holds no credentials on purpose: the Worker reads only its scheme, queries go
   through Hyperdrive, and the database password stays in the Hyperdrive configuration.
   `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE=postgresql://... npx wrangler deploy --secrets-file secrets.json`
   The local string is only needed because OpenNext's deploy starts a local proxy first. OpenNext also
   runs `pnpm exec wrangler`, so `pnpm` must be on `PATH`.
6. Sign in with `admin` / `umami` and change the password right away.

## Cloudflare Access

Two self-hosted Access applications cover the hostname:

- **Umami · painel**: `analytics.adrianosouzacosta.com.br`, allow policy for the owner.
- **Umami · coleta**: `/script.js`, `/recorder.js`, `/api/send`, `/api/batch`, `/api/record`, `/p`
  and `/q`, with a bypass policy so websites and apps can send events. The more specific paths win
  over the panel application.

Everything else, including `/login` and the API, asks for an Access sign-in first.

## Sending events from a mobile app

POST to `https://analytics.adrianosouzacosta.com.br/api/send` with a real `User-Agent` header:

```json
{ "type": "event", "payload": {
  "website": "<website id>", "hostname": "app.example.com",
  "url": "/onboarding/step-1", "name": "purchase", "data": { "plan": "pro" },
  "id": "<stable per-install id>" } }
```

Leave out `name` for a screen view. `id` keeps one person across networks, which retention depends on.

## Known gaps

- A payload `ip` (server-side tracking) gets no location on Workers: there is no MaxMind database.
- A request that queries the database takes about 2 s; a Prisma client is created per request.
- The Node-only `build:prisma:client` step (used by the Docker image scripts) does not work with
  `runtime = "cloudflare"`, so `build:cf` skips it.

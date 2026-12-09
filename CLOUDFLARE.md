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
| `src/components/icons.ts` | Exports the icons the app uses instead of `export * from 'lucide-react'`, which kept every icon in the server bundle. |
| `cloudflare/stubs/` | Server-only stand-ins aliased in `next.config.ts`: inert `redis`, `kafkajs` and `@clickhouse/client` (not used on Cloudflare; Umami builds a Redis client at import time), and a `lucide-react` with only the icons in use, because `@umami/react-zen` re-exports the whole package at runtime. Run `node cloudflare/stubs/generate-lucide-react.mjs` after using a new icon. |
| `package.json` (`build:cf`, `preview:cf`, `deploy:cf`) | Build and deploy scripts. |

The gzipped bundle is about 3.7 MB, so the Workers Paid plan is required (Free allows 3 MB).

## Hyperdrive caching is off

Hyperdrive caches read queries for 60 s by default. The panel then reads cached answers: a website,
funnel or report created a moment ago is missing from its list for up to a minute, so it looks as if
it was not created (on 08/12/2026 this produced a duplicate website). Collection only writes, which is
never cached, so caching bought nothing. It is disabled on the `umami` configuration
(`wrangler hyperdrive update <id> --caching-disabled`, 09/12/2026); create new ones with
`--caching-disabled`.

## Latency

A request served by a warm isolate takes about 30 ms of CPU. A cold isolate first runs the
startup (about 370 ms, parsing the 15 MB server bundle) and then loads the Next.js server on the
first request (about 700 ms of CPU in production), because OpenNext imports the server handler
lazily. With little traffic most requests reach a cold isolate, so they take 1 to 1.5 s end to end.
Trimming the bundle (icons, unused Redis/Kafka/ClickHouse clients) cut the cold CPU by about 18%.
Visitors do not wait on it: the tracker sends events in the background. A mobile app should do the same.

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
- **Umami · coleta**: `/script.js`, `/api/send` and `/api/batch`, with a bypass policy so websites
  and apps can send events. The more specific paths win over the panel application. Session replay
  (`/recorder.js`, `/api/record`) and pixels/links (`/p`, `/q`) are not used, so they stay behind
  the panel's sign-in.

Edge rules on the zone: the free plan's single rate limiting rule also covers `/api/send` and
`/api/batch` (300 requests per 10 s per IP, block for 10 s), a custom rule only lets `POST` and
`OPTIONS` reach them, and a response header rule adds HSTS, `nosniff` and `Referrer-Policy`.
The Worker's own collection limit (`COLLECT_RATE_LIMITER`) is approximate, so the zone rule is the
hard cap.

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
- The Node-only `build:prisma:client` step (used by the Docker image scripts) does not work with
  `runtime = "cloudflare"`, so `build:cf` skips it.

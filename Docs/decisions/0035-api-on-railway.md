# 0035 — The API and its socket on Railway

- **Status:** Accepted
- **Date:** 2026-11-29
- **Scope:** `apps/api/Dockerfile`, `.dockerignore`, `packages/database/src/migrate.ts`, the
  `API image` CI job; hosting of the API and realtime
- **Builds on:** 0008 (release readiness), 0033 and 0034 (task page load tests)
- **Changes:** 0008's rule that migrations are applied by hand before a deploy

## 1. The problem

On Vercel the API runs as a function and the socket as a second project whose connections
close every 4.5 minutes. Fluid compute bills active CPU and memory for every open socket, and
the load tests (0033, 0034) put one API process at 71–91% of a core with 100 active users.
That usage costs less as an always-on container than as functions.

## 2. Decision

**One container for the API and the socket.** `node apps/api/dist/bootstrap` already serves
REST and Socket.IO (`/api/v1/realtime/socket`) from one port; it is how the API runs locally.
`apps/realtime` exists only because a Vercel function can't hold sockets next to the API.

- **Image:** `apps/api/Dockerfile`, built from the repository root. Node 24 slim, production
  dependencies of `@devtrack/api` and its workspace packages only, runs as `node`,
  `NODE_ENV=production`. Nest closes sockets and the pool on SIGTERM.
- **No secrets in the image.** `.dockerignore` drops every `.env`; the API would load a root
  `.env` if one were present. Railway injects the variables.
- **Migrations run before each deploy.** Railway's pre-deploy command runs
  `node /app/packages/database/dist/migrate.js` in the new image. A failed migration stops the
  deploy and the old version keeps serving. It uses the same migrations table as
  `pnpm db:migrate`, so both share one history. Migrations must still work with the version
  that is running, which was already true on Vercel.
- **CI builds the image** (`API image` job): migrate twice against Postgres 17, start, check
  health and the socket path, stop with SIGTERM and expect exit 0.
- **Website:** stays on Vercel. `/api/v1/*` is still rewritten to the API, so cookies stay
  first-party. The browser opens the socket on the API's own domain.
- **Railway builds from the repository**, not from a registry image: pulling a private image
  needs the Pro plan, and a public one would publish the built code.
- **Settings live in the Railway dashboard** (below). `railway.json` can't be used by new
  services, and Railway's newer config file needs its CLI to apply, which is not worth it for
  one service.

## 3. Railway service settings

| Setting                            | Value                                                                                 |
| ---------------------------------- | ------------------------------------------------------------------------------------- |
| Region                             | EU West (Amsterdam), nearest to Neon London                                           |
| Source                             | This repository, `main`; root directory empty (build context is the repo root)        |
| Variable `RAILWAY_DOCKERFILE_PATH` | `apps/api/Dockerfile`                                                                 |
| Watch paths                        | `apps/api/**`, `packages/**`, `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml` |
| Pre-deploy command                 | `node /app/packages/database/dist/migrate.js`                                         |
| Health check path                  | `/api/v1/health`                                                                      |
| Restart policy                     | On failure                                                                            |
| Public domain                      | A custom domain, e.g. `api.<your domain>`                                             |

**Variables:** copy the Vercel API project's. Then:

- Don't set `API_PORT`: it wins over the `PORT` Railway assigns.
- `WEB_ORIGIN` is the website's origin. The socket accepts only that origin.
- `REDIS_URL` is required: the outbox publisher broadcasts through it.
- After the switch, check that rate limits still see the client's IP (`TRUST_PROXY`); Railway
  adds its own proxy hop.

## 4. Switching over

1. Deploy on Railway and open `https://<railway domain>/api/v1/health`.
2. On the Vercel website project, set `API_INTERNAL_URL` and `NEXT_PUBLIC_REALTIME_URL` to the
   Railway domain and redeploy. Check sign-in, a task page and a live update.
3. Set the GitHub variable `API_URL` to the Railway domain, so the scheduled jobs call it. Point
   the GitHub App webhook, and the OAuth callback if it uses the API's domain, at Railway.
4. **Rollback:** put the previous values back and redeploy the website. Both versions use the
   same database, Redis and bucket.
5. After a quiet week, turn off the Vercel API and realtime projects, then remove
   `apps/realtime` and the API's Vercel entry in a separate PR.

# Local load testing

Load-test DevTrack on your own machine with [k6](https://grafana.com/docs/k6/) (free, open
source). Everything runs locally: nothing reaches Neon, Upstash, Cloudflare (R2, the CDN
Worker, Turnstile), Resend or Sentry.

| Production    | Local stand-in                                                        |
| ------------- | --------------------------------------------------------------------- |
| Neon Postgres | Postgres 17 in Docker (`localhost:55432`)                             |
| Upstash Redis | Redis 7 in Docker (`localhost:56379`)                                 |
| Cloudflare R2 | [Garage](https://garagehq.deuxfleurs.fr) S3 server (`localhost:3900`) |
| CDN Worker    | None: media is read through presigned URLs straight from Garage       |
| Resend        | `MAIL_TRANSPORT=console`                                              |
| Turnstile     | Cloudflare's always-pass test keys                                    |

## Safety

The root `.env` points at the **production** database, and the API loads it for any variable
that is not already set. `cli.mjs` therefore starts from a blank copy of every variable in
`.env`, applies [`local.env`](local.env), and refuses to run if a database, Redis, storage or
website URL is not on localhost, or if Resend, Sentry, R2 or the GitHub App is configured
(`pnpm loadtest:test` covers this guard). Always start the API through `cli.mjs api` for load
tests, never with `pnpm dev`.

No secrets are committed. On first run `cli.mjs` generates random ones (proxy and realtime
secrets, the Garage access key and RPC secret) in `loadtest/.data/secrets.env`, which is
git-ignored; k6 reads the same file. `pnpm loadtest reset` deletes it with the data. Start the
containers through `cli.mjs` rather than `docker compose` directly, since it supplies them.

## Requirements

- Docker Desktop, running.
- k6: `winget install GrafanaLabs.k6` (Windows) or see the
  [k6 install guide](https://grafana.com/docs/k6/latest/set-up/install-k6/).

## Run

```sh
pnpm loadtest up      # containers, bucket + CORS, migrations
pnpm loadtest api     # builds and runs the API on :4000 (leave it running; --no-build to skip)
pnpm loadtest seed    # 10 teams x 5 users x 60 tasks; --teams --members --tasks to change
```

Then, in another terminal:

```sh
k6 run loadtest/k6/api.js                               # smoke: 2 users, 30 s
k6 run -e PROFILE=load -e VUS=50 loadtest/k6/api.js     # ramp to 50, hold 3 min
k6 run -e PROFILE=stress -e VUS=50 loadtest/k6/api.js   # 50 -> 100 -> 200
k6 run -e VUS=100 -e HOLD=60 loadtest/k6/realtime.js    # open sockets in project rooms
k6 run -e VUS=5 -e SIZE_KB=512 loadtest/k6/uploads.js   # attachments through Garage
```

Run `realtime.js` alongside `api.js` to see task and chat writes reach open sockets
(`realtime_events`). Seed at least as many users as VUs; extra VUs reuse users round-robin.

To click around the seeded data in a browser, run `pnpm loadtest web` and sign in at
`http://localhost:3000` with any email in `loadtest/.data/users.json` and the password in the
same file.

```sh
pnpm loadtest down    # stop containers, keep data
pnpm loadtest reset   # stop containers and delete all local data
```

## Scripts

- **`k6/api.js`**: a team member's session: opens the board (me, workspaces, project, tasks,
  unread counts), opens a task as the task page does (`GET /tasks/:id/page`; `-e TASK_PAGE=sections` sends
  the task and its ten sections separately, as before decision 0034), sometimes changes a status (30%), comments (10%) or uses chat. Thresholds: under 1% errors, p95 under 500 ms (reads 400 ms,
  writes 800 ms).
- **`k6/realtime.js`**: Socket.IO over a raw WebSocket: ticket, connect, join the project and
  workspace rooms, answer pings, count events. Threshold: ready in under 1 s at p95.
- **`k6/uploads.js`**: declare an attachment, `PUT` it to the presigned URL, complete it, list
  it and download it.

Each virtual user sends the website proxy's client-IP headers with its own fake IP, so rate
limits count per user as in production. Comment creation is limited to 60 per user per 10
minutes; keep long runs within it or seed more users.

## Reading the results

These numbers measure your machine, not Vercel. They are good for finding slow queries, N+1s,
lock contention, pool exhaustion and outbox or Redis bottlenecks, and for comparing before and
after a change. They do not show cold starts or Neon's network latency. k6 and the API share
the same CPU, so compare runs on the same machine rather than reading them as capacity.

The API runs as a single process with a pool of 5 database connections, like one Vercel
function instance. Production spreads load over many instances, so a local limit is a
per-instance limit.

Do not point k6 at production. If you need numbers from the real platform, use a Vercel preview
deployment with its own Neon branch, a small run, and a short duration.

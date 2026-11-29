# 0033 — Task page load test: one access query per task route

- **Status:** Accepted (PR #174; k6 script in the PR that adds this record)
- **Date:** 2026-11-29
- **Scope:** `TaskAccessService` and `findTaskAccess` (`packages/server-core`); `loadtest/k6/api.js`
- **Builds on:** 0032 (function startup cost)

## 1. The problem

Every task route loaded the task, then ran `findProjectAccess` for its project: two round trips
before reading any data. The task page sends about ten task-scoped requests when it opens, so a
task open cost about twenty setup queries plus one session lookup per request. Each one is a
network round trip to Neon, and more of them if the API ever runs outside Neon's region.

The k6 script also didn't match the page. It read a task's detail, comments and timeline. The
page reads the task, then ten sections in parallel: timeline, checklist, relations,
attachments, time entries, time in status, done prompts, pull requests, milestones and labels.
It doesn't read the comments list.

## 2. Decision

- `findTaskAccess(executor, userId, taskId)` loads a live task joined onto the same access
  query as `findProjectAccess`. Both share one set of columns and one `toProjectAccess` rule, so
  they can't drift.
- `ProjectAccessService.authorize(access, options)` applies the role and archived checks to
  either result. `TaskAccessService.require` keeps its signature.
- `loadtest/k6/api.js` opens a task as the page does: `GET /tasks/:id`, then the ten sections
  with `http.batch`.

## 3. Measurements

Local stack, 100 virtual users, `PROFILE=load` (1 min ramp, 3 min hold), the new task page
script, `pg_stat_statements` reset before each run. Runs in order: after, before, after again.

| Run           | Requests | Queries per request | Open task: median / p95 | All requests: p95 | API CPU (1 core = 100%) |
| ------------- | -------- | ------------------- | ----------------------- | ----------------- | ----------------------- |
| Before (#173) | 42,607   | 4.67                | 375 / 777 ms            | 749 ms            | 91%                     |
| After (#174)  | 41,810   | 4.15                | 332 / 891 ms            | 859 ms            | 89%                     |
| After, again  | 43,683   | 4.14                | 306 / 715 ms            | 705 ms            | 85%                     |

- **Queries per request fell 11%.** The standalone task lookup (21,835 calls) is gone, and the
  joined query costs the same in Postgres: 0.29 ms against 0.22 + 0.09 ms.
- **Opening a task got faster at the median:** 375 → 332 and 306 ms. The p95 moved both ways
  (777 → 891 and 715 ms): on this machine it varies by more than this change, so the p95 isn't
  evidence either way.

## 4. What the realistic script showed

With the page's real requests, 100 very active users keep one API process at **85–91% of a
core**. The old script kept it at about 74% with p95 192 ms. Every run missed the p95 targets
(500 ms overall, 400 ms reads). Requests queue behind one busy Node process, not behind
Postgres: queries run in well under 1 ms.

So:

- A single API process on **1 vCPU is at its limit** for 100 users who click without a break.
  Real users are less active, but plan on 2 vCPU or two instances for an always-on host.
- The task page's ten requests are the largest load. Each repeats session and access work.
  Loading the page in fewer requests (step 3 of the plan) is the next lever, and this script now
  measures it.

## 5. Rules from here

- **New section on the task page that loads its own data:** add its request to the "open task"
  batch in `loadtest/k6/api.js`, so load tests keep matching the page.
- **New task-scoped route:** authorize with `TaskAccessService.require`, not a task lookup
  followed by `ProjectAccessService.require`.

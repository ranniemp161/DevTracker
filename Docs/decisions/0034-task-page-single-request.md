# 0034 — The task page in one request

- **Status:** Accepted
- **Date:** 2026-11-29
- **Scope:** `GET /tasks/:id/page` (`apps/api/src/task-page`), `TaskAccessService.shared`; the
  website's task page (`features/projects/task-page.ts`, `TaskDetail`, `TaskTimeline`);
  `loadtest/k6/api.js`
- **Builds on:** 0033 (task page load test)

## 1. The problem

Opening a task sent 11 requests: the task, then ten sections in parallel. Each one ran the session
lookup and the task access check again. 0033 measured it with 100 active users: one API process
at 85–91% of a core, and every run over the p95 targets.

## 2. Decision

**API.** `GET /tasks/:id/page?timeline=all|comments` returns `{ task, sections }`
(`TaskPage` in `@devtrack/types`).

- Each section calls the service its own route calls, so the data is the same. An e2e test
  compares every section with its route.
- `TaskAccessService.shared(fn)` makes every access check inside `fn` share one `findTaskAccess`
  per user and task (`AsyncLocalStorage`). `authorize` still runs on every check, with that
  check's options. Outside `shared`, nothing changes.
- A missing or hidden task fails the whole page with the task routes' 404. A section that is
  refused (any 4xx) is left out. Anything else fails the request.
- `donePrompts` is left out on archived projects, where the page doesn't show prompts.
- The pull-request picker's repositories aren't included: that list only loads when the picker
  opens.

**Website.**

- `taskPaths` is the one place for each section's path. The section components read their data
  through it, so the paths the page fills can't drift from the ones the sections read.
- `useApiQuery(path, { load })`: an optional loader for the first load only. `reload` still
  fetches `path`.
- On a first visit, `TaskDetail` loads `/tasks/:id` through `taskPageLoader`. It writes each
  section into the request cache under its own path, then returns `{ task }`. The sections mount
  within the cache's 2 s freshness window and don't send their own requests.
- The timeline keeps its own list state, so it takes the prefetched first page once, at mount
  (`takePrefetchedTimeline`, at most 2 s old). Refreshes and "load more" fetch as before.
- If the page request fails with anything but 401 or 404, the task loads alone and every section
  loads itself, as before this change.
- A task already in the cache shows at once and its sections refresh themselves, as before.

What stays the same: explicit Save, live updates, each section's refetch after a change, and the
error and empty states.

## 3. Measurements

Local stack, 100 virtual users, `PROFILE=load`, the same API build for every run. `-e
TASK_PAGE=sections` sends the requests the page sent before this change. Runs in order: page,
sections, page.

| Run         | Requests | User sessions | Open task: median / p95 | All requests: median / p95 | Queries per session | API CPU (1 core = 100%) |
| ----------- | -------- | ------------- | ----------------------- | -------------------------- | ------------------- | ----------------------- |
| Page        | 24,968   | 3,005         | 101 / 717 ms            | 65 / 513 ms                | 58.3                | 74%                     |
| Sections    | 43,443   | 2,366         | 883 / 2,246 ms          | 272 / 763 ms               | 76.5                | 86%                     |
| Page, again | 26,994   | 3,240         | 64 / 291 ms             | 37 / 215 ms                | 58.7                | 71%                     |

- **Opening a task is 9–14 times faster at the median** (883 → 101 and 64 ms), with 43% fewer
  requests.
- **Users got more done in the same time:** 27–37% more sessions. Each session needs 24% fewer
  queries, and the API uses less CPU while doing more work.
- The second page run passed every threshold (p95 under 500 ms, reads under 400 ms). The first
  missed them by about 13 ms and 101 ms.
- The open-task time is the whole group: one page request, or the task plus the batch of ten.

## 4. Trade-off

The task used to show first, with the sections filling in after. Now the page shows when the
slowest section is ready. Under load that is far sooner than before (above). For one user it adds
the slowest section's time, at most a few tens of milliseconds here.

## 5. Rules from here

- **New section on the task page that loads its own data:** add its path to `taskPaths`, its
  data to `TaskPageSections` and `TaskPageService`, and its comparison to
  `test/task-page.e2e-spec.ts`. Without that, it still works but sends its own request again.
- **Writes keep their own routes.** The page endpoint only reads.
- **Don't use `TaskAccessService.shared` around writes.** A write that changes access (removing
  a member, archiving) must not reuse a check made before it.

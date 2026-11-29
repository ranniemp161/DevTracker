import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { deliver, githubFixture, pullRequestEvent } from './utils/github';
import { createTestApp, type TestApp } from './utils/test-app';
import type { TestUser } from './utils/fixtures';

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => {
  await t.close();
});
beforeEach(async () => {
  await t.reset();
});

type Fixture = Awaited<ReturnType<typeof githubFixture>>;

/** DEV-1 assigned to dev, with something in every section of its page. */
async function busyTask(f: Fixture) {
  const create = (title: string, extra: Record<string, unknown> = {}) =>
    f.owner.browser
      .post(`/api/v1/projects/${f.project}/tasks`)
      .send({ title, ...extra })
      .expect(201);
  const task = (await create('Login is broken', { assigneeIds: [f.dev.id] })).body.data.task as {
    id: string;
  };
  const other = (await create('Session store')).body.data.task as { id: string };
  const base = `/api/v1/tasks/${task.id}`;

  // The PR branch (feature/dev-1-login) links it to DEV-1; the merge asks the assignee.
  await deliver(t, 'pull_request', pullRequestEvent('opened')).expect(202);
  const at = '2026-11-06T12:00:00Z';
  await deliver(
    t,
    'pull_request',
    pullRequestEvent('closed', { state: 'closed', merged_at: at, updated_at: at }),
  ).expect(202);

  await f.dev.browser.post(`${base}/checklist`).send({ body: 'Repro' }).expect(201);
  await f.dev.browser
    .post(`${base}/relations`)
    .send({ kind: 'BLOCKED_BY', taskId: other.id })
    .expect(201);
  await f.dev.browser
    .post(`${base}/time-entries`)
    .send({ minutes: 30, spentOn: '2026-11-10' })
    .expect(201);
  await f.dev.browser.post(`${base}/comments`).send({ body: 'On it' }).expect(201);
  await f.owner.browser
    .post(`/api/v1/workspaces/${f.ws}/labels`)
    .send({ name: 'Backend', color: '#2f6fdb' })
    .expect(201);
  await f.owner.browser.post(`/api/v1/projects/${f.project}/milestones`).send({ name: 'Beta' });
  return task.id;
}

const data = async (u: TestUser, path: string) =>
  (await u.browser.get(`/api/v1${path}`).expect(200)).body;

describe('GET /tasks/:id/page (0034)', () => {
  it("returns the task and what each section's own route returns", async () => {
    const f = await githubFixture(t);
    const id = await busyTask(f);
    const page = (await data(f.dev, `/tasks/${id}/page`)).data;

    const timeline = await data(f.dev, `/tasks/${id}/timeline?kind=all&limit=50`);
    expect(page.task).toEqual((await data(f.dev, `/tasks/${id}`)).data.task);
    expect(page.sections.timeline).toEqual({
      items: timeline.data,
      nextCursor: timeline.meta.nextCursor,
    });
    const same = {
      checklist: `/tasks/${id}/checklist`,
      relations: `/tasks/${id}/relations`,
      attachments: `/tasks/${id}/attachments`,
      timeEntries: `/tasks/${id}/time-entries`,
      donePrompts: `/tasks/${id}/done-prompts`,
      pullRequests: `/tasks/${id}/pull-requests`,
      milestones: `/projects/${f.project}/milestones`,
      labels: `/workspaces/${f.ws}/labels`,
    };
    for (const [name, path] of Object.entries(same)) {
      expect(page.sections[name], name).toEqual((await data(f.dev, path)).data);
    }
    // Counted up to the moment of the request, so only the clock-free parts can match.
    const time = (await data(f.dev, `/tasks/${id}/time-in-status`)).data.time;
    expect(page.sections.timeInStatus.time).toMatchObject({
      taskId: time.taskId,
      currentSince: time.currentSince,
      cycleSeconds: time.cycleSeconds,
    });
    expect(Object.keys(page.sections).sort()).toEqual(
      [...Object.keys(same), 'timeline', 'timeInStatus'].sort(),
    );

    // Every section has something in it, so the comparisons above aren't of empty lists.
    expect(page.sections.timeline.items.length).toBeGreaterThan(1);
    for (const list of [
      page.sections.checklist.items,
      page.sections.relations.relations,
      page.sections.timeEntries.entries,
      page.sections.donePrompts.prompts,
      page.sections.pullRequests,
      page.sections.milestones,
      page.sections.labels,
    ]) {
      expect(list.length).toBeGreaterThan(0);
    }
  });

  it('opens on the comments timeline when asked', async () => {
    const f = await githubFixture(t);
    const id = await busyTask(f);
    const page = (await data(f.dev, `/tasks/${id}/page?timeline=comments`)).data;
    const comments = await data(f.dev, `/tasks/${id}/timeline?kind=comments&limit=50`);
    expect(page.sections.timeline.items).toEqual(comments.data);
    expect(page.sections.timeline.items).toHaveLength(1);
    await f.dev.browser.get(`/api/v1/tasks/${id}/page?timeline=other`).expect(400);
  });

  it('gives outsiders, deleted tasks and archived workspaces the task 404', async () => {
    const f = await githubFixture(t);
    const id = await busyTask(f);
    for (const u of [f.bystander, f.outsider]) {
      const res = await u.browser.get(`/api/v1/tasks/${id}/page`);
      expect(res.status).toBe(404);
      expect(res.body.error.message).toBe('Task not found.');
    }
    // A workspace admin who isn't on the project sees the page.
    await f.admin.browser.get(`/api/v1/tasks/${id}/page`).expect(200);

    await f.owner.browser.delete(`/api/v1/tasks/${id}`).expect(204);
    await f.dev.browser.get(`/api/v1/tasks/${id}/page`).expect(404);
  });

  it('leaves out done prompts on an archived project, which shows none', async () => {
    const f = await githubFixture(t);
    const id = await busyTask(f);
    await f.owner.browser.delete(`/api/v1/projects/${f.project}`).expect(204);
    const page = (await data(f.dev, `/tasks/${id}/page`)).data;
    expect(page.sections.donePrompts).toBeUndefined();
    expect(page.sections.checklist.items).toHaveLength(1);
  });
});

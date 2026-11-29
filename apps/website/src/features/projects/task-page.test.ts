import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => vi.fn<(path: string) => Promise<unknown>>());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  api,
  onApiWrite: () => () => undefined,
}));

const { ApiError } = await import('@/lib/api');
const { clearApiCache, readCache } = await import('@/lib/api-cache');
const { sectionPaths, takePrefetchedTimeline, taskPageLoader, taskPaths } =
  await import('./task-page');

const project = { id: 'p1', workspaceId: 'w1' };
const task = { id: 't1', title: 'Login is broken' };
const sections = {
  timeline: { items: [{ id: 'c1' }], nextCursor: 'next' },
  checklist: { items: [{ id: 'i1' }] },
  relations: { relations: [] },
  attachments: { attachments: [], uploadsEnabled: true },
  timeEntries: { entries: [{ id: 'e1' }] },
  timeInStatus: { time: { taskId: 't1' } },
  donePrompts: { prompts: [] },
  pullRequests: [{ id: 'pr1' }],
  milestones: [{ id: 'm1' }],
  labels: [{ id: 'l1' }],
};

beforeEach(() => {
  clearApiCache();
  api.mockReset();
  takePrefetchedTimeline(taskPaths.timeline('t1', 'all'));
});
afterEach(() => vi.useRealTimers());

describe('taskPageLoader (0034)', () => {
  it('asks for the page once and caches every section under the path that section reads', async () => {
    api.mockResolvedValue({ task, sections });
    const result = await taskPageLoader('t1', project, 'all')(taskPaths.task('t1'));

    expect(api.mock.calls).toEqual([['/tasks/t1/page?timeline=all']]);
    expect(result).toEqual({ task });
    const paths = sectionPaths('t1', project);
    for (const [name, path] of Object.entries(paths)) {
      expect(readCache(path)?.data, name).toEqual(sections[name as keyof typeof paths]);
    }
    expect(paths).toEqual({
      checklist: '/tasks/t1/checklist',
      relations: '/tasks/t1/relations',
      attachments: '/tasks/t1/attachments',
      timeEntries: '/tasks/t1/time-entries',
      timeInStatus: '/tasks/t1/time-in-status',
      donePrompts: '/tasks/t1/done-prompts',
      pullRequests: '/tasks/t1/pull-requests',
      milestones: '/projects/p1/milestones',
      labels: '/workspaces/w1/labels',
    });
  });

  it('leaves out what the page left out, so that section loads itself', async () => {
    const { donePrompts: _left, ...rest } = sections;
    api.mockResolvedValue({ task, sections: rest });
    await taskPageLoader('t1', project, 'all')(taskPaths.task('t1'));
    expect(readCache('/tasks/t1/done-prompts')).toBeUndefined();
    expect(readCache('/tasks/t1/checklist')).toBeDefined();
  });

  it('hands the first timeline page over once, and not after a moment', async () => {
    api.mockResolvedValue({ task, sections });
    await taskPageLoader('t1', project, 'comments')(taskPaths.task('t1'));
    expect(api.mock.calls[0]).toEqual(['/tasks/t1/page?timeline=comments']);
    const path = taskPaths.timeline('t1', 'comments');
    expect(path).toBe('/tasks/t1/timeline?kind=comments&limit=50');
    expect(takePrefetchedTimeline(path)).toEqual({
      items: [{ id: 'c1' }],
      nextCursor: 'next',
      hasMore: true,
    });
    expect(takePrefetchedTimeline(path)).toBeUndefined();

    vi.useFakeTimers();
    await taskPageLoader('t1', project, 'comments')(taskPaths.task('t1'));
    vi.advanceTimersByTime(2_001);
    expect(takePrefetchedTimeline(path)).toBeUndefined();
  });

  it('loads the task alone if the page request fails, but not for a missing task or sign-out', async () => {
    api.mockImplementation(async (path) => {
      if (path.endsWith('/page?timeline=all')) throw new ApiError(500, 'INTERNAL_ERROR', 'boom');
      return { task };
    });
    expect(await taskPageLoader('t1', project, 'all')('/tasks/t1')).toEqual({ task });
    expect(readCache('/tasks/t1/checklist')).toBeUndefined();

    for (const status of [401, 404]) {
      api.mockReset();
      api.mockRejectedValue(new ApiError(status, 'NOT_FOUND', 'Task not found.'));
      await expect(taskPageLoader('t1', project, 'all')('/tasks/t1')).rejects.toMatchObject({
        status,
      });
      expect(api).toHaveBeenCalledTimes(1);
    }
  });
});

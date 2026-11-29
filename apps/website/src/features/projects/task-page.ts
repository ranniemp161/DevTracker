import type { TaskPage, TaskPageSections, TimelineItem } from '@devtrack/types';
import { api, ApiError, type Page } from '@/lib/api';
import { writeCache, type Loader } from '@/lib/api-cache';
import type { TimelineFilter } from '../collaboration/timeline-items';

/**
 * Where each section of the task page loads its data. The sections read these paths, and
 * `taskPageLoader` fills the cache under the same ones, so the two can't drift (decision 0034).
 */
export const taskPaths = {
  task: (taskId: string) => `/tasks/${taskId}`,
  checklist: (taskId: string) => `/tasks/${taskId}/checklist`,
  relations: (taskId: string) => `/tasks/${taskId}/relations`,
  attachments: (taskId: string) => `/tasks/${taskId}/attachments`,
  timeEntries: (taskId: string) => `/tasks/${taskId}/time-entries`,
  timeInStatus: (taskId: string) => `/tasks/${taskId}/time-in-status`,
  donePrompts: (taskId: string) => `/tasks/${taskId}/done-prompts`,
  pullRequests: (taskId: string) => `/tasks/${taskId}/pull-requests`,
  timeline: (taskId: string, filter: TimelineFilter) =>
    `/tasks/${taskId}/timeline?kind=${filter}&limit=50`,
  milestones: (projectId: string) => `/projects/${projectId}/milestones`,
  labels: (workspaceId: string) => `/workspaces/${workspaceId}/labels`,
};

/** The sections that use the request cache; the timeline keeps its own list state. */
type CachedSection = Exclude<keyof TaskPageSections, 'timeline'>;

/** The project the task belongs to: where its milestones and labels load from. */
interface PageProject {
  id: string;
  workspaceId: string;
}

/** The cache path of each section in a `GET /tasks/:id/page` response. */
export function sectionPaths(taskId: string, project: PageProject): Record<CachedSection, string> {
  return {
    checklist: taskPaths.checklist(taskId),
    relations: taskPaths.relations(taskId),
    attachments: taskPaths.attachments(taskId),
    timeEntries: taskPaths.timeEntries(taskId),
    timeInStatus: taskPaths.timeInStatus(taskId),
    donePrompts: taskPaths.donePrompts(taskId),
    pullRequests: taskPaths.pullRequests(taskId),
    milestones: taskPaths.milestones(project.id),
    labels: taskPaths.labels(project.workspaceId),
  };
}

/** How long a prefetched timeline page may wait for the timeline to mount. */
const TIMELINE_FRESH_MS = 2_000;
const prefetchedTimelines = new Map<string, { page: Page<TimelineItem>; at: number }>();

/**
 * The timeline page `taskPageLoader` fetched for `path`, once: the next load of the same path,
 * and any load after a moment, fetches as usual.
 */
export function takePrefetchedTimeline(path: string): Page<TimelineItem> | undefined {
  const entry = prefetchedTimelines.get(path);
  prefetchedTimelines.delete(path);
  if (!entry || Date.now() - entry.at > TIMELINE_FRESH_MS) return undefined;
  return entry.page;
}

/**
 * Loads `/tasks/:id` through `GET /tasks/:id/page`, and puts each section in the cache under its
 * own path first, so the sections show at once instead of each sending a request. Only the first
 * load uses it: saves and live updates reload `/tasks/:id` alone, as before.
 *
 * If the page request fails for any reason but a missing task or a signed-out session, the task
 * loads on its own and every section loads itself, as it did before the page request existed.
 */
export function taskPageLoader(
  taskId: string,
  project: PageProject,
  timeline: TimelineFilter,
): Loader {
  return async (path) => {
    let page: TaskPage;
    try {
      page = await api<TaskPage>(`/tasks/${taskId}/page?timeline=${timeline}`);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 404)) throw err;
      return api(path);
    }
    const paths = sectionPaths(taskId, project);
    for (const [name, data] of Object.entries(page.sections)) {
      if (name === 'timeline') continue;
      const sectionPath = paths[name as CachedSection];
      if (sectionPath) writeCache(sectionPath, data);
    }
    if (page.sections.timeline) {
      const { items, nextCursor } = page.sections.timeline;
      prefetchedTimelines.set(taskPaths.timeline(taskId, timeline), {
        page: { items, nextCursor, hasMore: nextCursor !== null },
        at: Date.now(),
      });
    }
    return { task: page.task };
  };
}

import type { TaskDonePrompt, TimelineItem } from './collaboration.js';
import type { LinkedPullRequest } from './github.js';
import type {
  Label,
  Milestone,
  RelatedTask,
  Task,
  TaskChecklistItem,
  TaskTimeInStatus,
  TimeEntry,
} from './project.js';
import type { TaskAttachment } from './task-attachment.js';

/**
 * `GET /tasks/:id/page` (decision 0034): a task and what its page shows, in one request. Each
 * section is what its own route returns. A section that failed is left out, and the page loads
 * it from its own route.
 */
export interface TaskPage {
  task: Task;
  sections: Partial<TaskPageSections>;
}

export interface TaskPageSections {
  /** `GET /tasks/:id/timeline?kind=…&limit=50`: its first page. */
  timeline: { items: TimelineItem[]; nextCursor: string | null };
  checklist: { items: TaskChecklistItem[] };
  relations: { relations: RelatedTask[] };
  attachments: { attachments: TaskAttachment[]; uploadsEnabled: boolean };
  timeEntries: { entries: TimeEntry[] };
  timeInStatus: { time: TaskTimeInStatus };
  /** Left out for archived projects, whose page doesn't show prompts. */
  donePrompts: { prompts: TaskDonePrompt[] };
  pullRequests: LinkedPullRequest[];
  milestones: Milestone[];
  labels: Label[];
}

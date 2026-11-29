import { HttpException, Injectable } from '@nestjs/common';
import type { TaskPage, TaskPageSections } from '@devtrack/types';
import type { TaskPageQuery } from '@devtrack/validators';
import { CommentsService } from '../comments/comments.service';
import { PullRequestsService } from '../github/pull-requests/pull-requests.service';
import { LabelsService } from '../labels/labels.service';
import { MilestonesService } from '../milestones/milestones.service';
import { TaskAccessService } from '../tasks/task-access.service';
import { TaskAttachmentsService } from '../tasks/task-attachments.service';
import { TaskChecklistService } from '../tasks/task-checklist.service';
import { TaskDonePrompts } from '../tasks/task-done-prompts.service';
import { TaskRelationsService } from '../tasks/task-relations.service';
import { TasksService } from '../tasks/tasks.service';
import { TimeEntriesService } from '../time-entries/time-entries.service';

/** The first timeline page, as the task page asks for it (`limit=50`). */
export const TASK_PAGE_TIMELINE_LIMIT = 50;

type Loaders = { [K in keyof TaskPageSections]: () => Promise<TaskPageSections[K]> };

/**
 * Decision 0034: a task and every section its page loads, in one request. Each section calls the
 * service its own route calls, so the data is the same, and the task's access is looked up once.
 */
@Injectable()
export class TaskPageService {
  constructor(
    private readonly taskAccess: TaskAccessService,
    private readonly tasks: TasksService,
    private readonly comments: CommentsService,
    private readonly checklist: TaskChecklistService,
    private readonly relations: TaskRelationsService,
    private readonly attachments: TaskAttachmentsService,
    private readonly timeEntries: TimeEntriesService,
    private readonly prompts: TaskDonePrompts,
    private readonly pullRequests: PullRequestsService,
    private readonly milestones: MilestonesService,
    private readonly labels: LabelsService,
  ) {}

  load(userId: string, taskId: string, query: TaskPageQuery): Promise<TaskPage> {
    return TaskAccessService.shared(async () => {
      // A missing or hidden task fails the whole page with the task routes' 404.
      const { access } = await this.taskAccess.require(userId, taskId);
      const { project } = access;
      const loaders: Partial<Loaders> = {
        timeline: async () => {
          const page = await this.comments.timeline(userId, taskId, {
            kind: query.timeline,
            limit: TASK_PAGE_TIMELINE_LIMIT,
          });
          return { items: page.items, nextCursor: page.nextCursor };
        },
        checklist: async () => ({ items: await this.checklist.list(userId, taskId) }),
        relations: async () => ({ relations: await this.relations.list(userId, taskId) }),
        attachments: () => this.attachments.list(userId, taskId),
        timeEntries: async () => ({ entries: await this.timeEntries.list(userId, taskId) }),
        timeInStatus: async () => ({ time: await this.tasks.timeInStatus(userId, taskId) }),
        pullRequests: () => this.pullRequests.listForTask(userId, taskId),
        milestones: () => this.milestones.list(userId, project.id),
        labels: () => this.labels.list(userId, project.workspaceId),
      };
      // The page doesn't show "Mark done?" prompts on an archived project.
      if (project.status !== 'ARCHIVED') {
        loaders.donePrompts = async () => ({
          prompts: await this.prompts.listOpen(userId, taskId),
        });
      }

      const [task, ...loaded] = await Promise.all([
        this.tasks.get(userId, taskId),
        ...Object.entries(loaders).map(([name, load]) => section(name, load)),
      ]);
      const sections: Partial<TaskPageSections> = Object.fromEntries(
        loaded.filter((entry) => entry !== null),
      );
      return { task, sections };
    });
  }
}

/**
 * Runs one section. A refusal (any 4xx) leaves it out, and the page then loads it from its own
 * route and shows that route's error, as it always has. Anything else fails the request.
 */
async function section(name: string, load: () => Promise<unknown>) {
  try {
    return [name, await load()] as const;
  } catch (err) {
    if (err instanceof HttpException && err.getStatus() < 500) return null;
    throw err;
  }
}

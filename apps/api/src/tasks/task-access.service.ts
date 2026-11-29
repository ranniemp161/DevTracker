import { AsyncLocalStorage } from 'node:async_hooks';
import { Inject, Injectable } from '@nestjs/common';
import { tasks, type Database } from '@devtrack/database';
import { findTaskAccess } from '@devtrack/server-core';
import { AppException } from '../common/errors/app.exception';
import { DATABASE } from '../database/database.module';
import {
  ProjectAccessService,
  type ProjectAccess,
  type ProjectAccessOptions,
} from '../projects/project-access.service';

export type TaskRow = typeof tasks.$inferSelect;

type Found = Awaited<ReturnType<typeof findTaskAccess>>;

/** Lookups shared by everything inside one `TaskAccessService.shared` call. */
const sharedLookups = new AsyncLocalStorage<Map<string, Promise<Found>>>();

/** Resolves a live (not deleted) task and authorizes through its project. */
@Injectable()
export class TaskAccessService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly projects: ProjectAccessService,
  ) {}

  /**
   * Runs `fn` with one task lookup per (user, task), however many services check access inside
   * it. For read-only work that answers one request, such as the task page (decision 0034):
   * the rules in `authorize` still run on every check.
   */
  static shared<T>(fn: () => Promise<T>): Promise<T> {
    return sharedLookups.run(new Map(), fn);
  }

  async require(
    userId: string,
    taskId: string,
    options: ProjectAccessOptions = {},
  ): Promise<{ task: TaskRow; access: ProjectAccess }> {
    // One query for the task and its project's access. Outsiders get the same 404 as for a
    // task that doesn't exist, so they can't learn that it does.
    const row = await this.find(userId, taskId);
    if (!row) throw taskNotFound();
    return { task: row.task, access: this.projects.authorize(row.access, options) };
  }

  private find(userId: string, taskId: string): Promise<Found> {
    const lookups = sharedLookups.getStore();
    if (!lookups) return findTaskAccess(this.db, userId, taskId);
    const key = `${userId}:${taskId}`;
    let lookup = lookups.get(key);
    if (!lookup) lookups.set(key, (lookup = findTaskAccess(this.db, userId, taskId)));
    return lookup;
  }
}

export const taskNotFound = () => AppException.notFound('Task not found.');

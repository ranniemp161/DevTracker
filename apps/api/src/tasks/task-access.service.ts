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

/** Resolves a live (not deleted) task and authorizes through its project. */
@Injectable()
export class TaskAccessService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly projects: ProjectAccessService,
  ) {}

  async require(
    userId: string,
    taskId: string,
    options: ProjectAccessOptions = {},
  ): Promise<{ task: TaskRow; access: ProjectAccess }> {
    // One query for the task and its project's access. Outsiders get the same 404 as for a
    // task that doesn't exist, so they can't learn that it does.
    const row = await findTaskAccess(this.db, userId, taskId);
    if (!row) throw taskNotFound();
    return { task: row.task, access: this.projects.authorize(row.access, options) };
  }
}

export const taskNotFound = () => AppException.notFound('Task not found.');

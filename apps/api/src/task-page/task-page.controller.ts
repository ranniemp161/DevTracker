import { Controller, Get, Header, Param, Query } from '@nestjs/common';
import type { TaskPage } from '@devtrack/types';
import { taskPageQuerySchema, type TaskPageQuery } from '@devtrack/validators';
import { CurrentUser } from '../common/decorators/auth.decorators';
import { UuidParamPipe } from '../common/pipes/uuid-param.pipe';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import type { User } from '../users/users.service';
import { TaskPageService } from './task-page.service';

/** Decision 0034: the task page in one request. */
@Controller()
export class TaskPageController {
  constructor(private readonly page: TaskPageService) {}

  @Get('tasks/:id/page')
  @Header('Cache-Control', 'private, no-store')
  get(
    @CurrentUser() user: User,
    @Param('id', UuidParamPipe) taskId: string,
    @Query(new ZodValidationPipe(taskPageQuerySchema)) query: TaskPageQuery,
  ): Promise<TaskPage> {
    return this.page.load(user.id, taskId, query);
  }
}

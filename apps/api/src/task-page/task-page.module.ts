import { Module } from '@nestjs/common';
import { CommentsModule } from '../comments/comments.module';
import { GithubModule } from '../github/github.module';
import { LabelsModule } from '../labels/labels.module';
import { MilestonesModule } from '../milestones/milestones.module';
import { TasksModule } from '../tasks/tasks.module';
import { TimeEntriesModule } from '../time-entries/time-entries.module';
import { TaskPageController } from './task-page.controller';
import { TaskPageService } from './task-page.service';

/** Decision 0034: the task page in one request. Reads only; every write keeps its own route. */
@Module({
  imports: [
    CommentsModule,
    GithubModule,
    LabelsModule,
    MilestonesModule,
    TasksModule,
    TimeEntriesModule,
  ],
  controllers: [TaskPageController],
  providers: [TaskPageService],
})
export class TaskPageModule {}

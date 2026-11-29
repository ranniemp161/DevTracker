import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Database } from '@devtrack/database';
import { ProjectAccessService } from '../projects/project-access.service';
import { TaskAccessService } from './task-access.service';

const findTaskAccess = vi.hoisted(() => vi.fn());
vi.mock('@devtrack/server-core', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  findTaskAccess,
}));

const access = {
  project: { id: 'p', status: 'ACTIVE' },
  workspaceRole: 'MEMBER',
  canManage: false,
  isWorkspaceAdmin: false,
  canTriage: true,
  internalTriageInEffect: false,
  mustPropose: false,
};

describe('TaskAccessService (0034)', () => {
  const db = {} as Database;
  const service = new TaskAccessService(db, new ProjectAccessService(db));

  beforeEach(() => {
    findTaskAccess.mockReset();
    findTaskAccess.mockResolvedValue({ task: { id: 't' }, access });
  });

  it('looks the task up on every check outside `shared`', async () => {
    await service.require('u', 't');
    await service.require('u', 't');
    expect(findTaskAccess).toHaveBeenCalledTimes(2);
  });

  it('looks each (user, task) up once inside `shared`, and still applies the rules', async () => {
    await TaskAccessService.shared(async () => {
      await Promise.all([service.require('u', 't'), service.require('u', 't')]);
      await service.require('u', 'other');
      await expect(service.require('u', 't', { manage: true })).rejects.toThrow(/project lead/);
    });
    expect(findTaskAccess.mock.calls.map((call) => call.slice(1))).toEqual([
      ['u', 't'],
      ['u', 'other'],
    ]);
  });

  it('forgets the lookups when `shared` returns', async () => {
    await TaskAccessService.shared(() => service.require('u', 't'));
    await TaskAccessService.shared(() => service.require('u', 't'));
    expect(findTaskAccess).toHaveBeenCalledTimes(2);
  });
});

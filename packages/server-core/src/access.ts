import {
  and,
  eq,
  gt,
  isNull,
  workspaceMembers,
  workspaces,
  projectMembers,
  projects,
  sessions,
  sql,
  tasks,
  users,
  type Executor,
} from '@devtrack/database';
import { isUuid } from './uuid.js';
import { hasAtLeastRole } from './roles.js';

/** Shared visibility queries. A denial and a missing resource both return null. */
export async function findWorkspaceAccess(executor: Executor, userId: string, workspaceId: string) {
  if (!isUuid(workspaceId)) return null;
  const [row] = await executor
    .select({ workspace: workspaces, membership: workspaceMembers })
    .from(workspaces)
    .innerJoin(
      workspaceMembers,
      and(eq(workspaceMembers.workspaceId, workspaces.id), eq(workspaceMembers.userId, userId)),
    )
    .where(and(eq(workspaces.id, workspaceId), isNull(workspaces.archivedAt)))
    .limit(1);

  return row ?? null;
}

/** True when the outer query's project has at least one lead (0023 §4). */
export const projectHasLeads = sql<boolean>`exists (select 1 from ${projectMembers} where ${projectMembers.projectId} = ${projects.id} and ${projectMembers.role} = 'lead')`;

/**
 * Who triages and who proposes (decision record 0024 §2). Shared by `findProjectAccess` and
 * the project list, which reads `hasLeads` per row.
 * - Triage required: in effect at once; leads and admins (`canManage`) triage, everyone else proposes.
 * - Triage not required: everyone triages until the project has a lead (0023 §4); nobody proposes.
 */
export function triageRules(canManage: boolean, hasLeads: boolean, internalTriage: boolean) {
  return {
    canTriage: canManage || (!internalTriage && !hasLeads),
    internalTriageInEffect: internalTriage,
    mustPropose: internalTriage && !canManage,
  };
}

/** The columns `findProjectAccess` and `findTaskAccess` read to decide access. */
const projectAccessColumns = {
  project: projects,
  workspaceRole: workspaceMembers.role,
  projectMembershipId: projectMembers.id,
  projectRole: projectMembers.role,
  hasLeads: projectHasLeads,
};

type ProjectAccessRow = {
  project: typeof projects.$inferSelect;
  workspaceRole: typeof workspaceMembers.$inferSelect.role;
  projectMembershipId: string | null;
  projectRole: typeof projectMembers.$inferSelect.role | null;
  hasLeads: boolean;
};

/** Workspace Owners/Admins see every project; Members only the ones they were added to. */
function toProjectAccess(row: ProjectAccessRow) {
  const isWorkspaceAdmin = hasAtLeastRole(row.workspaceRole, 'ADMIN');
  if (!isWorkspaceAdmin && !row.projectMembershipId) return null;
  // Decision record 0023 §2: a lead manages their own project, never others.
  const canManage = isWorkspaceAdmin || row.projectRole === 'lead';
  const { canTriage, internalTriageInEffect, mustPropose } = triageRules(
    canManage,
    row.hasLeads,
    row.project.internalTriage,
  );
  return {
    project: row.project,
    workspaceRole: row.workspaceRole,
    canManage,
    isWorkspaceAdmin,
    canTriage,
    internalTriageInEffect,
    mustPropose,
  };
}

export async function findProjectAccess(executor: Executor, userId: string, projectId: string) {
  if (!isUuid(projectId)) return null;
  const [row] = await executor
    .select(projectAccessColumns)
    .from(projects)
    .innerJoin(
      workspaces,
      and(eq(workspaces.id, projects.workspaceId), isNull(workspaces.archivedAt)),
    )
    .innerJoin(
      workspaceMembers,
      and(
        eq(workspaceMembers.workspaceId, projects.workspaceId),
        eq(workspaceMembers.userId, userId),
      ),
    )
    .leftJoin(
      projectMembers,
      and(eq(projectMembers.projectId, projects.id), eq(projectMembers.userId, userId)),
    )
    .where(eq(projects.id, projectId))
    .limit(1);

  return row ? toProjectAccess(row) : null;
}

/**
 * A live (not deleted) task and the user's access to its project, in one query: the same rules
 * as `findProjectAccess`, which task routes would otherwise run after loading the task.
 */
export async function findTaskAccess(executor: Executor, userId: string, taskId: string) {
  if (!isUuid(taskId)) return null;
  const [row] = await executor
    .select({ task: tasks, ...projectAccessColumns })
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .innerJoin(
      workspaces,
      and(eq(workspaces.id, projects.workspaceId), isNull(workspaces.archivedAt)),
    )
    .innerJoin(
      workspaceMembers,
      and(
        eq(workspaceMembers.workspaceId, projects.workspaceId),
        eq(workspaceMembers.userId, userId),
      ),
    )
    .leftJoin(
      projectMembers,
      and(eq(projectMembers.projectId, projects.id), eq(projectMembers.userId, userId)),
    )
    .where(and(eq(tasks.id, taskId), isNull(tasks.deletedAt)))
    .limit(1);

  if (!row) return null;
  const access = toProjectAccess(row);
  return access ? { task: row.task, access } : null;
}

export async function findActiveSession(executor: Executor, sessionId: string) {
  if (!isUuid(sessionId)) return null;
  const [row] = await executor
    .select({ session: sessions, user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.id, sessionId), gt(sessions.expiresAt, new Date())))
    .limit(1);
  return row ?? null;
}

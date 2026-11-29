// Seeds the local load-test database through the API (so data is shaped exactly as the app
// writes it), with two shortcuts in SQL that skip email round-trips: marking users verified
// and adding workspace members without invitations. Writes loadtest/.data/users.json for k6.
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const here = dirname(fileURLToPath(import.meta.url));
const pg = createRequire(resolve(here, '../packages/database/package.json'))('pg');

export const PASSWORD = 'local load test password';
const STATUSES = ['BACKLOG', 'TODO', 'IN_PROGRESS', 'IN_REVIEW', 'DONE'];

/** A fake client IP per user, so rate limits are per user as behind the production proxy. */
export const clientIpFor = (team, member) =>
  `10.${Math.floor(team / 250)}.${team % 250}.${member + 1}`;

export async function seed(env, argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      teams: { type: 'string', default: '10' },
      members: { type: 'string', default: '5' },
      tasks: { type: 'string', default: '60' },
    },
  });
  const teams = Number(values.teams);
  const members = Number(values.members);
  const tasks = Number(values.tasks);
  const api = `http://localhost:${env.API_PORT}/api/v1`;
  const run = Date.now().toString(36);

  const health = await fetch(`${api}/health`).catch(() => null);
  if (!health)
    throw new Error(`The API is not running on ${api}. Start it: node loadtest/cli.mjs api`);

  const db = new pg.Client({ connectionString: env.DATABASE_URL });
  await db.connect();
  const users = [];
  try {
    const started = Date.now();
    // A few teams at a time: registration hashes passwords (Argon2), which is CPU-bound.
    for (let first = 0; first < teams; first += 4) {
      const batch = [];
      for (let t = first; t < Math.min(first + 4, teams); t++) {
        batch.push(seedTeam({ api, env, db, run, team: t, members, tasks }));
      }
      for (const team of await Promise.all(batch)) users.push(...team);
      console.log(`Seeded ${Math.min(first + 4, teams)}/${teams} teams`);
    }
    console.log(`Done in ${Math.round((Date.now() - started) / 1000)} s`);
  } finally {
    await db.end();
  }

  const out = resolve(here, '.data/users.json');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify({ password: PASSWORD, users }, null, 2)}\n`);
  console.log(`${users.length} users written to ${out}`);
}

async function seedTeam({ api, env, db, run, team, members, tasks }) {
  const people = [];
  for (let m = 0; m < members; m++) {
    const username = `lt-${run}-t${team}-u${m}`;
    const client = new Client(api, env, clientIpFor(team, m));
    const res = await client.post('/auth/register', {
      email: `${username}@example.com`,
      username,
      password: PASSWORD,
    });
    people.push({ client, id: res.data.user.id, email: `${username}@example.com` });
  }
  await db.query('UPDATE users SET email_verified_at = now() WHERE id = ANY($1::uuid[])', [
    people.map((p) => p.id),
  ]);

  const [owner, ...rest] = people;
  const workspace = (await owner.client.post('/workspaces', { name: `Load team ${team}` })).data
    .workspace;
  const project = (
    await owner.client.post(`/workspaces/${workspace.id}/projects`, {
      name: `Load project ${team}`,
      key: 'LOAD',
      internalTriage: false,
    })
  ).data.project;
  for (const p of rest) {
    await db.query(
      `INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'MEMBER')`,
      [workspace.id, p.id],
    );
    await owner.client.post(`/projects/${project.id}/members`, { userId: p.id });
  }

  const taskIds = [];
  for (let i = 0; i < tasks; i++) {
    const assignee = people[i % people.length];
    const task = (
      await owner.client.post(`/projects/${project.id}/tasks`, {
        title: `Load task ${i + 1}`,
        description: `Seeded task ${i + 1} for local load tests.`,
        status: STATUSES[i % STATUSES.length],
        assigneeIds: [assignee.id],
      })
    ).data.task;
    taskIds.push(task.id);
  }
  // Some history to read back: comments on the first tasks and project chat.
  for (const [i, p] of people.entries()) {
    await p.client.post(`/tasks/${taskIds[i % taskIds.length]}/comments`, {
      body: `Seed comment from member ${i}.`,
    });
    await p.client.post(`/projects/${project.id}/messages`, {
      body: `Hello from member ${i}.`,
      clientRequestId: randomUUID(),
    });
  }

  return people.map((p, m) => ({
    email: p.email,
    ip: clientIpFor(team, m),
    workspaceId: workspace.id,
    projectId: project.id,
    taskIds,
  }));
}

/** A signed-in browser: keeps the session cookie and sends the headers the website's proxy adds. */
class Client {
  cookies = new Map();

  constructor(api, env, ip) {
    this.api = api;
    this.headers = {
      'content-type': 'application/json',
      origin: env.WEB_ORIGIN,
      'x-devtrack-proxy-secret': env.WEB_PROXY_SECRET,
      'x-devtrack-client-ip': ip,
    };
  }

  async post(path, body) {
    const res = await fetch(`${this.api}${path}`, {
      method: 'POST',
      headers: {
        ...this.headers,
        cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
      },
      body: JSON.stringify(body),
    });
    for (const header of res.headers.getSetCookie()) {
      const [pair] = header.split(';');
      const eq = pair.indexOf('=');
      this.cookies.set(pair.slice(0, eq), pair.slice(eq + 1));
    }
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(
        `POST ${path} failed with ${res.status}: ${JSON.stringify(json.error ?? json)}`,
      );
    }
    return json;
  }
}

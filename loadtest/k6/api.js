// A team member working in DevTrack: opens the board, opens a task (the same requests as the
// task page), reads chat, and now and then moves a task, comments or sends a message. Think
// time between pages.
//
//   k6 run loadtest/k6/api.js                         smoke (2 VUs, 30 s)
//   k6 run -e PROFILE=load -e VUS=50 loadtest/k6/api.js
//   k6 run -e TASK_PAGE=sections ...   open tasks the way the page did before decision 0034
import http from 'k6/http';
import { check, group, sleep } from 'k6';
import { API, currentUser, headersFor, login, pick, stagesFor } from './lib.js';

export const options = {
  stages: stagesFor(),
  // Keep the session cookie across iterations, like a browser tab that stays signed in.
  noCookiesReset: true,
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<500'],
    'http_req_duration{kind:read}': ['p(95)<400'],
    'http_req_duration{kind:write}': ['p(95)<800'],
    checks: ['rate>0.99'],
  },
};

const STATUSES = ['TODO', 'IN_PROGRESS', 'IN_REVIEW', 'DONE'];
let signedIn = false;

function get(path, name, headers) {
  const res = http.get(`${API}${path}`, { headers, tags: { name: `GET ${name}`, kind: 'read' } });
  check(res, { [`GET ${name} 200`]: (r) => r.status === 200 });
  return res;
}

/** Parallel GETs, like the sections of a page that each load their own data. */
function getAll(headers, requests) {
  const responses = http.batch(
    requests.map(([path, name]) => ({
      method: 'GET',
      url: `${API}${path}`,
      params: { headers, tags: { name: `GET ${name}`, kind: 'read' } },
    })),
  );
  responses.forEach((res, i) =>
    check(res, { [`GET ${requests[i][1]} 200`]: (r) => r.status === 200 }),
  );
}

function write(method, path, name, body, headers) {
  const res = http.request(method, `${API}${path}`, body ? JSON.stringify(body) : null, {
    headers,
    tags: { name: `${method} ${name}`, kind: 'write' },
  });
  check(res, { [`${method} ${name} 2xx`]: (r) => r.status >= 200 && r.status < 300 });
  return res;
}

export default function () {
  const user = currentUser();
  const headers = headersFor(user);
  if (!signedIn) {
    login(user);
    signedIn = true;
  }
  const { workspaceId: ws, projectId: project } = user;

  group('open board', () => {
    get('/auth/me', '/auth/me', headers);
    get('/workspaces', '/workspaces', headers);
    get(`/projects/${project}`, '/projects/:id', headers);
    get(`/projects/${project}/tasks`, '/projects/:id/tasks', headers);
    get('/notifications/unread-count', '/notifications/unread-count', headers);
    get(`/workspaces/${ws}/chat/unread`, '/workspaces/:id/chat/unread', headers);
  });
  sleep(1 + Math.random() * 2);

  const task = pick(user.taskIds);
  group('open task', () => {
    if (__ENV.TASK_PAGE === 'sections') {
      // The page before decision 0034: the task first, then every section in parallel.
      get(`/tasks/${task}`, '/tasks/:id', headers);
      getAll(headers, [
        [`/tasks/${task}/timeline?kind=all&limit=50`, '/tasks/:id/timeline'],
        [`/tasks/${task}/checklist`, '/tasks/:id/checklist'],
        [`/tasks/${task}/relations`, '/tasks/:id/relations'],
        [`/tasks/${task}/attachments`, '/tasks/:id/attachments'],
        [`/tasks/${task}/time-entries`, '/tasks/:id/time-entries'],
        [`/tasks/${task}/time-in-status`, '/tasks/:id/time-in-status'],
        [`/tasks/${task}/done-prompts`, '/tasks/:id/done-prompts'],
        [`/tasks/${task}/pull-requests`, '/tasks/:id/pull-requests'],
        [`/projects/${project}/milestones`, '/projects/:id/milestones'],
        [`/workspaces/${ws}/labels`, '/workspaces/:id/labels'],
      ]);
    } else {
      // As the task page loads now (decision 0034): the task and every section at once.
      get(`/tasks/${task}/page?timeline=all`, '/tasks/:id/page', headers);
    }
  });
  sleep(1 + Math.random() * 2);

  const roll = Math.random();
  if (roll < 0.3) {
    write(
      'PATCH',
      `/tasks/${task}/status`,
      '/tasks/:id/status',
      { status: pick(STATUSES) },
      headers,
    );
  } else if (roll < 0.4) {
    // Comment creation is limited to 60 per user per 10 minutes (RATE_LIMITS).
    write(
      'POST',
      `/tasks/${task}/comments`,
      '/tasks/:id/comments',
      { body: 'k6 comment' },
      headers,
    );
  }

  if (Math.random() < 0.3) {
    group('chat', () => {
      const page = get(`/projects/${project}/messages`, '/projects/:id/messages', headers);
      const messages = page.status === 200 ? page.json('data.messages') : [];
      const sequence = messages.length > 0 ? messages[messages.length - 1].sequence : 0;
      if (Math.random() < 0.3) {
        write(
          'POST',
          `/projects/${project}/messages`,
          '/projects/:id/messages',
          { body: 'k6 message', clientRequestId: `k6-${__VU}-${__ITER}-${Date.now()}` },
          headers,
        );
      }
      write(
        'PUT',
        `/projects/${project}/chat/read`,
        '/projects/:id/chat/read',
        { sequence },
        headers,
      );
    });
  }

  if (Math.random() < 0.2) get(`/workspaces/${ws}/my-tasks`, '/workspaces/:id/my-tasks', headers);
  sleep(1 + Math.random() * 3);
}

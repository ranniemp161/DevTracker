// Task attachments end to end against local storage (Garage in place of R2): declare a file,
// PUT it to the presigned URL as the browser does, complete it, then list and download it.
//
//   k6 run -e VUS=5 -e SIZE_KB=512 loadtest/k6/uploads.js
import http from 'k6/http';
import { check, sleep } from 'k6';
import { API, currentUser, headersFor, login, pick } from './lib.js';

const SIZE = Number(__ENV.SIZE_KB || 256) * 1024;
const FILE = 'x'.repeat(SIZE);

export const options = {
  vus: Number(__ENV.VUS || 2),
  duration: __ENV.DURATION || '30s',
  noCookiesReset: true,
  thresholds: { http_req_failed: ['rate<0.01'], checks: ['rate>0.99'] },
};

let signedIn = false;

export default function () {
  const user = currentUser();
  const headers = headersFor(user);
  if (!signedIn) {
    login(user);
    signedIn = true;
  }
  const task = pick(user.taskIds);
  const file = { name: `k6-${__VU}-${__ITER}.md`, contentType: 'text/markdown', size: SIZE };

  const prepared = http.post(`${API}/tasks/${task}/attachments`, JSON.stringify(file), {
    headers,
    tags: { name: 'POST /tasks/:id/attachments' },
  });
  if (!check(prepared, { 'prepare 2xx': (r) => r.status === 201 || r.status === 200 })) return;
  const { id, url, headers: uploadHeaders } = prepared.json('data');

  const put = http.put(url, FILE, {
    headers: { ...uploadHeaders, Origin: headers.Origin },
    tags: { name: 'PUT storage (presigned)' },
  });
  if (!check(put, { 'storage PUT 200': (r) => r.status === 200 })) return;

  const done = http.post(`${API}/tasks/${task}/attachments/${id}/complete`, null, {
    headers,
    tags: { name: 'POST /tasks/:id/attachments/:id/complete' },
  });
  check(done, { 'complete 2xx': (r) => r.status === 201 || r.status === 200 });

  const list = http.get(`${API}/tasks/${task}/attachments`, {
    headers,
    tags: { name: 'GET /tasks/:id/attachments' },
  });
  check(list, { 'list 200': (r) => r.status === 200 });
  const mine = (list.json('data.attachments') || []).find((a) => a.id === id);
  if (check(mine, { 'attachment listed with a URL': (a) => Boolean(a && a.url) })) {
    const read = http.get(mine.url, { tags: { name: 'GET storage (presigned)' } });
    check(read, { 'storage GET 200': (r) => r.status === 200 && r.body.length === SIZE });
  }
  sleep(1);
}

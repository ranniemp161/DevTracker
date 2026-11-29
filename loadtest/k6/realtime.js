// Open sockets: each VU signs in, gets a connection ticket, opens a Socket.IO connection,
// joins its project room and holds it, as an open DevTrack tab does. Run it alongside api.js
// to see whether task and chat writes reach the sockets.
//
//   k6 run -e VUS=100 -e HOLD=60 loadtest/k6/realtime.js
import http from 'k6/http';
import { check } from 'k6';
import { Counter, Trend } from 'k6/metrics';
import { WebSocket } from 'k6/websockets';
import { API, BASE_URL, currentUser, headersFor, login } from './lib.js';

const HOLD_MS = Number(__ENV.HOLD || 60) * 1000;

export const options = {
  scenarios: {
    sockets: {
      executor: 'ramping-vus',
      stages: [
        { duration: '30s', target: Number(__ENV.VUS || 20) },
        { duration: `${Math.round(HOLD_MS / 1000) + 30}s`, target: Number(__ENV.VUS || 20) },
        { duration: '10s', target: 0 },
      ],
    },
  },
  noCookiesReset: true,
  thresholds: {
    realtime_ready_ms: ['p(95)<1000'],
    realtime_failures: ['count==0'],
  },
};

const readyMs = new Trend('realtime_ready_ms', true);
const failures = new Counter('realtime_failures');
const events = new Counter('realtime_events');
let signedIn = false;

export default function () {
  const user = currentUser();
  const headers = headersFor(user);
  if (!signedIn) {
    login(user);
    signedIn = true;
  }
  const ticket = http.post(`${API}/realtime/token`, null, {
    headers,
    tags: { name: 'POST /realtime/token' },
  });
  if (!check(ticket, { 'ticket 200': (r) => r.status === 200 })) {
    failures.add(1);
    return;
  }
  const token = ticket.json('data.token');

  // Socket.IO v4 over a raw WebSocket (Engine.IO protocol 4):
  // "0{..}" open, "40{auth}" connect, "42[event, data]" event, "2"/"3" ping/pong.
  const url = `${BASE_URL.replace(/^http/, 'ws')}/api/v1/realtime/socket/?EIO=4&transport=websocket`;
  const started = Date.now();
  const ws = new WebSocket(url, null, { headers: { Origin: headers.Origin } });
  let ready = false;

  ws.onmessage = (e) => {
    const frame = String(e.data);
    if (frame === '2') return ws.send('3');
    if (frame.startsWith('0')) return ws.send(`40${JSON.stringify({ token })}`);
    if (frame.startsWith('44')) {
      failures.add(1);
      return ws.close();
    }
    if (!frame.startsWith('42')) return;
    const [type] = JSON.parse(frame.slice(2));
    if (type === 'realtime.ready') {
      ready = true;
      readyMs.add(Date.now() - started);
      ws.send(`42${JSON.stringify(['subscribe', { room: `project:${user.projectId}` }])}`);
      ws.send(`42${JSON.stringify(['subscribe', { room: `workspace:${user.workspaceId}` }])}`);
    } else if (!type.startsWith('realtime.')) {
      events.add(1, { type });
    }
  };
  ws.onerror = () => failures.add(1);
  ws.onclose = () => {
    if (!ready) failures.add(1);
  };
  setTimeout(() => ws.close(), HOLD_MS);
}

// Shared setup for the k6 scripts: seeded users, the headers the website's proxy would add,
// and sign-in. Run the scripts with `k6 run loadtest/k6/<script>.js` after seeding.
import http from 'k6/http';
import { check, fail } from 'k6';
import { SharedArray } from 'k6/data';

export const BASE_URL = __ENV.BASE_URL || 'http://localhost:4000';
export const API = `${BASE_URL}/api/v1`;

/**
 * Values from loadtest/local.env and the generated loadtest/.data/secrets.env, so the origin
 * and proxy secret match the running API.
 */
const localEnv = Object.fromEntries(
  `${open('../local.env')}\n${open('../.data/secrets.env')}`
    .split(/\r?\n/)
    .filter((line) => /^[A-Z_]+=/.test(line))
    .map((line) => {
      const eq = line.indexOf('=');
      return [line.slice(0, eq), line.slice(eq + 1).replace(/^"|"$/g, '')];
    }),
);

const seeded = JSON.parse(open('../.data/users.json'));
const users = new SharedArray('users', () => seeded.users);

/** Each virtual user acts as one seeded user (reused round-robin if there are more VUs). */
export function currentUser() {
  if (users.length === 0) fail('No seeded users: run node loadtest/cli.mjs seed');
  return users[(__VU - 1) % users.length];
}

/**
 * The website's proxy forwards the browser's IP with a shared secret; sending a different
 * IP per user keeps rate limits per user, as in production, instead of all on 127.0.0.1.
 */
export function headersFor(user) {
  return {
    'Content-Type': 'application/json',
    Origin: localEnv.WEB_ORIGIN,
    'x-devtrack-proxy-secret': localEnv.WEB_PROXY_SECRET,
    'x-devtrack-client-ip': user.ip,
  };
}

/** Signs in; the session cookie then lives in this VU's cookie jar. */
export function login(user) {
  const res = http.post(
    `${API}/auth/login`,
    JSON.stringify({ email: user.email, password: seeded.password }),
    { headers: headersFor(user), tags: { name: 'POST /auth/login' } },
  );
  if (!check(res, { 'login 200': (r) => r.status === 200 })) {
    fail(`login failed for ${user.email}: ${res.status} ${res.body}`);
  }
}

export const pick = (items) => items[Math.floor(Math.random() * items.length)];

/** Load profiles: PROFILE=smoke (default), load or stress; VUS scales load and stress. */
export function stagesFor(profile = __ENV.PROFILE || 'smoke') {
  const vus = Number(__ENV.VUS || 50);
  switch (profile) {
    case 'smoke':
      return [{ duration: '30s', target: 2 }];
    case 'load':
      return [
        { duration: '1m', target: vus },
        { duration: '3m', target: vus },
        { duration: '30s', target: 0 },
      ];
    case 'stress':
      return [
        { duration: '1m', target: vus },
        { duration: '2m', target: vus * 2 },
        { duration: '2m', target: vus * 4 },
        { duration: '1m', target: 0 },
      ];
    default:
      fail(`Unknown PROFILE ${profile}: use smoke, load or stress`);
  }
}

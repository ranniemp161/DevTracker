// node --test loadtest/
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { assertLocal, loadtestEnv, localSecrets } from './cli.mjs';

const local = {
  NODE_ENV: 'development',
  MAIL_TRANSPORT: 'console',
  DATABASE_URL: 'postgresql://devtrack:devtrack@localhost:55432/devtrack',
  REDIS_URL: 'redis://localhost:56379',
  R2_ENDPOINT: 'http://localhost:3900',
  WEB_ORIGIN: 'http://localhost:3000',
};

test('local.env passes the guard and overrides every root .env value', () => {
  const env = loadtestEnv();
  assert.match(env.DATABASE_URL, /@localhost:/);
  assert.equal(env.MAIL_TRANSPORT, 'console');
});

test('refuses a database, Redis or storage that is not on localhost', () => {
  for (const [name, value] of [
    ['DATABASE_URL', 'postgresql://u:p@ep-x-pooler.aws.neon.tech/db?sslmode=require'],
    ['REDIS_URL', 'rediss://default:x@eu1.upstash.io:6379'],
    ['R2_ENDPOINT', 'https://acct.r2.cloudflarestorage.com'],
  ]) {
    assert.throws(() => assertLocal({ ...local, [name]: value }), new RegExp(name));
  }
});

test('refuses anything that would reach a real outside service', () => {
  for (const name of ['R2_ACCOUNT_ID', 'RESEND_API_KEY', 'SENTRY_DSN', 'TASK_MEDIA_CDN_ORIGIN']) {
    assert.throws(() => assertLocal({ ...local, [name]: 'x' }), new RegExp(name));
  }
  assert.throws(() => assertLocal({ ...local, MAIL_TRANSPORT: 'resend' }), /MAIL_TRANSPORT/);
  assert.throws(() => assertLocal({ ...local, NODE_ENV: 'production' }), /NODE_ENV/);
  assert.throws(() => assertLocal({ ...local, DATABASE_URL: '' }), /DATABASE_URL/);
});

test('generates local secrets once, in Garage formats, and reuses them', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'loadtest-')), 'secrets.env');
  const first = localSecrets(file);
  assert.match(first.R2_ACCESS_KEY_ID, /^GK[0-9a-f]{24}$/);
  assert.match(first.R2_SECRET_ACCESS_KEY, /^[0-9a-f]{64}$/);
  assert.match(first.GARAGE_RPC_SECRET, /^[0-9a-f]{64}$/);
  assert.ok(first.WEB_PROXY_SECRET.length >= 32 && first.REALTIME_SECRET.length >= 32);
  assert.deepEqual(localSecrets(file), first);
});

test('committed load-test files hold no secrets (secret scanners flag long random values)', () => {
  for (const name of ['local.env', 'garage.toml', 'docker-compose.yml']) {
    // Cloudflare's published always-pass Turnstile test keys are the one allowed exception.
    const text = readFileSync(new URL(name, import.meta.url), 'utf8').replace(/1x0{20,}AA/g, '');
    assert.doesNotMatch(text, /[0-9a-fA-F]{24,}/, `${name} contains a long hex value`);
  }
});

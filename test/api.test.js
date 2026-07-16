import test from 'node:test';
import assert from 'node:assert/strict';
import { createDb } from '../db.js';
import { createApp } from '../server.js';

function makeApp({ rewrite } = {}) {
  const db = createDb(':memory:', ['Ann', 'Bee']);
  const app = createApp({ db, rewrite: rewrite ?? (async (t) => `casual: ${t}`) });
  return { db, app };
}

async function login(app, name, pin) {
  const res = await app.request('/api/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, pin }),
  });
  const cookie = res.headers.get('set-cookie')?.split(';')[0] ?? '';
  return { res, cookie };
}

test('GET /api/people works without auth and lists roster', async () => {
  const { app } = makeApp();
  const res = await app.request('/api/people');
  assert.equal(res.status, 200);
  const people = await res.json();
  assert.deepEqual(people.map((p) => p.name), ['Ann', 'Bee']);
});

test('first login sets PIN; same PIN works again; wrong PIN rejected', async () => {
  const { app } = makeApp();
  const first = await login(app, 'Ann', '1234');
  assert.equal(first.res.status, 200);
  const again = await login(app, 'Ann', '1234');
  assert.equal(again.res.status, 200);
  const wrong = await login(app, 'Ann', '9999');
  assert.equal(wrong.res.status, 401);
});

test('login with unknown name or malformed pin fails', async () => {
  const { app } = makeApp();
  assert.equal((await login(app, 'Nobody', '1234')).res.status, 401);
  assert.equal((await login(app, 'Ann', '12')).res.status, 400);
  assert.equal((await login(app, 'Ann', 'abcd')).res.status, 400);
});

test('GET /api/me returns logged-in person; 401 without cookie', async () => {
  const { app } = makeApp();
  const { cookie } = await login(app, 'Ann', '1234');
  const me = await app.request('/api/me', { headers: { cookie } });
  assert.equal(me.status, 200);
  assert.equal((await me.json()).name, 'Ann');
  assert.equal((await app.request('/api/me')).status, 401);
});

test('logout invalidates the session', async () => {
  const { app } = makeApp();
  const { cookie } = await login(app, 'Ann', '1234');
  const out = await app.request('/api/logout', { method: 'POST', headers: { cookie } });
  assert.equal(out.status, 200);
  assert.equal((await app.request('/api/me', { headers: { cookie } })).status, 401);
});

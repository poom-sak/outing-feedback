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

test('POST /api/rewrite returns rewritten text and stores nothing', async () => {
  const { app, db } = makeApp();
  const { cookie } = await login(app, 'Ann', '1234');
  const res = await app.request('/api/rewrite', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ text: 'hello there' }),
  });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).rewritten, 'casual: hello there');
  const bee = db.getPersonByName('Bee');
  assert.equal(db.getInbox(bee.id).length, 0);
  assert.equal(db.getInbox(db.getPersonByName('Ann').id).length, 0);
});

test('POST /api/rewrite validates length and requires auth', async () => {
  const { app } = makeApp();
  const { cookie } = await login(app, 'Ann', '1234');
  const post = (body, headers = { 'content-type': 'application/json', cookie }) =>
    app.request('/api/rewrite', { method: 'POST', headers, body: JSON.stringify(body) });
  assert.equal((await post({ text: '' })).status, 400);
  assert.equal((await post({ text: 'x'.repeat(2001) })).status, 400);
  assert.equal(
    (await app.request('/api/rewrite', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'hi' }),
    })).status,
    401
  );
});

test('POST /api/rewrite returns 502 when the rewriter fails', async () => {
  const { app } = makeApp({ rewrite: async () => { throw new Error('boom'); } });
  const { cookie } = await login(app, 'Ann', '1234');
  const res = await app.request('/api/rewrite', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ text: 'hi' }),
  });
  assert.equal(res.status, 502);
});

test('POST /api/messages stores message; recipient sees it, sender does not', async () => {
  const { app } = makeApp();
  const ann = await login(app, 'Ann', '1234');
  const bee = await login(app, 'Bee', '5678');
  const people = await (await app.request('/api/people')).json();
  const beeId = people.find((p) => p.name === 'Bee').id;

  const send = await app.request('/api/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: ann.cookie },
    body: JSON.stringify({ recipient_id: beeId, body: 'nice work lately!' }),
  });
  assert.equal(send.status, 200);

  const beeInbox = await (await app.request('/api/inbox', { headers: { cookie: bee.cookie } })).json();
  assert.equal(beeInbox.length, 1);
  assert.equal(beeInbox[0].body, 'nice work lately!');
  assert.deepEqual(Object.keys(beeInbox[0]).sort(), ['body', 'date']);

  const annInbox = await (await app.request('/api/inbox', { headers: { cookie: ann.cookie } })).json();
  assert.equal(annInbox.length, 0);
});

test('POST /api/messages rejects unknown recipient and bad body', async () => {
  const { app } = makeApp();
  const { cookie } = await login(app, 'Ann', '1234');
  const post = (body) =>
    app.request('/api/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify(body),
    });
  assert.equal((await post({ recipient_id: 999, body: 'hi' })).status, 400);
  assert.equal((await post({ recipient_id: 1, body: '' })).status, 400);
  assert.equal((await post({ recipient_id: 'x', body: 'hi' })).status, 400);
});

test('GET /api/inbox requires auth', async () => {
  const { app } = makeApp();
  assert.equal((await app.request('/api/inbox')).status, 401);
});

test('messages are stored encrypted at rest; only the recipient inbox decrypts them', async () => {
  const { app, db } = makeApp();
  const ann = await login(app, 'Ann', '1234');
  const bee = await login(app, 'Bee', '5678');
  const people = await (await app.request('/api/people')).json();
  const beeId = people.find((p) => p.name === 'Bee').id;

  const send = await app.request('/api/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: ann.cookie },
    body: JSON.stringify({ recipient_id: beeId, body: 'top secret feedback' }),
  });
  assert.equal(send.status, 200);

  const raw = db.getInbox(beeId);
  assert.equal(raw.length, 1);
  assert.notEqual(raw[0].body, 'top secret feedback');
  assert.ok(!raw[0].body.includes('top secret feedback'));

  const inbox = await (await app.request('/api/inbox', { headers: { cookie: bee.cookie } })).json();
  assert.equal(inbox[0].body, 'top secret feedback');
});

test('sending to a person who has never logged in is rejected', async () => {
  const { app } = makeApp();
  const ann = await login(app, 'Ann', '1234');
  const people = await (await app.request('/api/people')).json();
  const beeId = people.find((p) => p.name === 'Bee').id;
  const res = await app.request('/api/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: ann.cookie },
    body: JSON.stringify({ recipient_id: beeId, body: 'hello' }),
  });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /not logged in/);
});

test('people list exposes readiness so the UI can filter recipients', async () => {
  const { app } = makeApp();
  await login(app, 'Ann', '1234');
  const people = await (await app.request('/api/people')).json();
  assert.ok(people.find((p) => p.name === 'Ann').ready);
  assert.ok(!people.find((p) => p.name === 'Bee').ready);
});

// helper: send a message from an authed sender
async function sendMsg(app, cookie, payload) {
  return app.request('/api/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify(payload),
  });
}

test('invalid MBTI is rejected; valid MBTI is accepted', async () => {
  const { app } = makeApp();
  const ann = await login(app, 'Ann', '1234');
  await login(app, 'Bee', '5678');
  const beeId = (await (await app.request('/api/people')).json()).find((p) => p.name === 'Bee').id;
  assert.equal((await sendMsg(app, ann.cookie, { recipient_id: beeId, body: 'x', mbti: 'XXXX' })).status, 400);
  assert.equal((await sendMsg(app, ann.cookie, { recipient_id: beeId, body: 'x', mbti: 'INTJ' })).status, 200);
});

test('GET /api/mbti aggregates counts and does not map types to messages', async () => {
  const { app } = makeApp();
  const ann = await login(app, 'Ann', '1234');
  const bee = await login(app, 'Bee', '5678');
  const beeId = (await (await app.request('/api/people')).json()).find((p) => p.name === 'Bee').id;

  await sendMsg(app, ann.cookie, { recipient_id: beeId, body: 'a', mbti: 'INTJ' });
  await sendMsg(app, ann.cookie, { recipient_id: beeId, body: 'b', mbti: 'INTJ' });
  await sendMsg(app, ann.cookie, { recipient_id: beeId, body: 'c', mbti: 'ENFP' });
  await sendMsg(app, ann.cookie, { recipient_id: beeId, body: 'd' }); // no MBTI

  const summary = await (await app.request('/api/mbti', { headers: { cookie: bee.cookie } })).json();
  assert.deepEqual(summary, [{ mbti: 'INTJ', count: 2 }, { mbti: 'ENFP', count: 1 }]);

  // inbox itself never exposes the per-message MBTI
  const inbox = await (await app.request('/api/inbox', { headers: { cookie: bee.cookie } })).json();
  assert.ok(inbox.every((m) => !('mbti' in m)));
});

test('GET /api/mbti requires auth', async () => {
  const { app } = makeApp();
  assert.equal((await app.request('/api/mbti')).status, 401);
});

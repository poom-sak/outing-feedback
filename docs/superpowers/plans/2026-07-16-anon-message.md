# Anon Message Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One-time internal web app where anyone in the company sends anonymous feedback to a chosen colleague; Claude rewrites each message into a casual, style-anonymized tone; recipients read their own inbox.

**Architecture:** Single Node.js process — Hono serves a JSON API and a static mobile-first SPA (vanilla JS). SQLite (better-sqlite3) file storage. Claude API (Haiku 4.5, per approved spec) called server-side for rewrites. Anonymity is structural: no sender id, original text, or IPs are ever stored.

**Tech Stack:** Node.js (ES modules), hono + @hono/node-server, better-sqlite3, @anthropic-ai/sdk, node:test for tests.

**Spec:** `docs/superpowers/specs/2026-07-16-anon-message-design.md`

## Global Constraints

- Message body length: 1–2,000 characters (validated server-side).
- PIN: exactly 4 digits (`/^\d{4}$/`).
- `messages` table columns are exactly: `id, recipient_id, body, created_at` — never add sender-related data.
- Original (pre-rewrite) message text must never be persisted or logged.
- Inbox responses expose only `body` and `date` (date = `YYYY-MM-DD`, no time).
- Login failures return generic errors (no user enumeration); no lockout.
- Claude model: `claude-haiku-4-5` (user-approved in spec); API key from `ANTHROPIC_API_KEY` env var, server-side only.
- Server listens on `0.0.0.0:3000`.
- All source files are ES modules (`"type": "module"` in package.json).

## File Structure

```
anon-message/
  package.json       # scripts: start, test; deps
  db.js              # SQLite setup, seeding, queries, PIN hashing
  server.js          # createApp() with all API routes + entry point (static serving, listen)
  rewrite.js         # Claude API call + rewrite prompt
  roster.json        # array of names — organizer edits
  README.md          # run instructions
  public/
    index.html       # single page: login / send / inbox views
    app.js           # vanilla JS SPA logic
    style.css        # mobile-first styles
  test/
    db.test.js       # db module tests
    api.test.js      # API tests via app.request(), Claude stubbed
  data.db            # created at runtime (gitignored)
```

---

### Task 1: Project scaffold + database module

**Files:**
- Create: `package.json`
- Create: `db.js`
- Test: `test/db.test.js`

**Interfaces:**
- Produces (used by Tasks 2–4):
  - `createDb(path: string, rosterNames: string[])` → db object with methods:
    - `getPeople(): {id: number, name: string}[]` (sorted by name)
    - `getPersonByName(name: string): {id, name, pin_hash} | undefined`
    - `getPersonById(id: number): {id, name} | undefined`
    - `setPin(id: number, pin: string): void` (hashes internally)
    - `insertMessage(recipientId: number, body: string): void`
    - `getInbox(recipientId: number): {body: string, date: string}[]` (newest first)
    - `columns(table: string): string[]` (test helper)
    - `close(): void`
  - `hashPin(pin: string): string` and `verifyPin(pin: string, stored: string): boolean`

- [ ] **Step 1: Create package.json**

```json
{
  "name": "anon-message",
  "private": true,
  "type": "module",
  "scripts": {
    "start": "node server.js",
    "test": "node --test test/"
  }
}
```

- [ ] **Step 2: Install dependencies**

Run: `npm install hono @hono/node-server better-sqlite3 @anthropic-ai/sdk`
Expected: packages added to `package.json` dependencies, `node_modules/` created (gitignored).

- [ ] **Step 3: Write the failing test**

Create `test/db.test.js`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDb, hashPin, verifyPin } from '../db.js';

test('seeds roster and lists people sorted by name', () => {
  const db = createDb(':memory:', ['Bee', 'Ann']);
  assert.deepEqual(db.getPeople().map((p) => p.name), ['Ann', 'Bee']);
  db.close();
});

test('seeding twice does not duplicate people', () => {
  const db = createDb(':memory:', ['Ann', 'Ann']);
  assert.equal(db.getPeople().length, 1);
  db.close();
});

test('pin hash verifies correct pin and rejects wrong pin', () => {
  const stored = hashPin('1234');
  assert.ok(verifyPin('1234', stored));
  assert.ok(!verifyPin('9999', stored));
});

test('setPin stores a hash that verifies', () => {
  const db = createDb(':memory:', ['Ann']);
  const ann = db.getPersonByName('Ann');
  assert.equal(ann.pin_hash, null);
  db.setPin(ann.id, '4321');
  assert.ok(verifyPin('4321', db.getPersonByName('Ann').pin_hash));
  db.close();
});

test('inbox returns body and date only, newest first', () => {
  const db = createDb(':memory:', ['Ann', 'Bee']);
  const ann = db.getPersonByName('Ann');
  db.insertMessage(ann.id, 'first');
  db.insertMessage(ann.id, 'second');
  const inbox = db.getInbox(ann.id);
  assert.equal(inbox.length, 2);
  assert.equal(inbox[0].body, 'second');
  assert.deepEqual(Object.keys(inbox[0]).sort(), ['body', 'date']);
  assert.match(inbox[0].date, /^\d{4}-\d{2}-\d{2}$/);
  db.close();
});

test('inbox is scoped to the recipient', () => {
  const db = createDb(':memory:', ['Ann', 'Bee']);
  const ann = db.getPersonByName('Ann');
  const bee = db.getPersonByName('Bee');
  db.insertMessage(ann.id, 'for ann');
  assert.equal(db.getInbox(bee.id).length, 0);
  db.close();
});

test('messages table has no sender-related columns (structural anonymity)', () => {
  const db = createDb(':memory:', ['Ann']);
  assert.deepEqual(db.columns('messages').sort(), ['body', 'created_at', 'id', 'recipient_id']);
  db.close();
});
```

- [ ] **Step 4: Run tests to verify they fail**

Run: `npm test`
Expected: FAIL — `Cannot find module '../db.js'`.

- [ ] **Step 5: Implement db.js**

```js
import Database from 'better-sqlite3';
import crypto from 'node:crypto';

export function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(pin, salt, 32).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPin(pin, stored) {
  const [salt, hash] = stored.split(':');
  const candidate = crypto.scryptSync(pin, salt, 32).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(candidate, 'hex'));
}

export function createDb(path, rosterNames) {
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.exec(`
    CREATE TABLE IF NOT EXISTS people (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      pin_hash TEXT
    );
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY,
      recipient_id INTEGER NOT NULL REFERENCES people(id),
      body TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
  const seed = db.prepare('INSERT OR IGNORE INTO people (name) VALUES (?)');
  for (const name of rosterNames) seed.run(name);

  return {
    getPeople() {
      return db.prepare('SELECT id, name FROM people ORDER BY name').all();
    },
    getPersonByName(name) {
      return db.prepare('SELECT id, name, pin_hash FROM people WHERE name = ?').get(name);
    },
    getPersonById(id) {
      return db.prepare('SELECT id, name FROM people WHERE id = ?').get(id);
    },
    setPin(id, pin) {
      db.prepare('UPDATE people SET pin_hash = ? WHERE id = ?').run(hashPin(pin), id);
    },
    insertMessage(recipientId, body) {
      db.prepare('INSERT INTO messages (recipient_id, body, created_at) VALUES (?, ?, ?)')
        .run(recipientId, body, new Date().toISOString());
    },
    getInbox(recipientId) {
      return db
        .prepare(
          "SELECT body, substr(created_at, 1, 10) AS date FROM messages WHERE recipient_id = ? ORDER BY id DESC"
        )
        .all(recipientId);
    },
    columns(table) {
      return db.prepare('SELECT name FROM pragma_table_info(?)').all(table).map((r) => r.name);
    },
    close() {
      db.close();
    },
  };
}
```

- [ ] **Step 6: Run tests to verify they pass**

Run: `npm test`
Expected: PASS — 7 tests.

- [ ] **Step 7: Commit**

```bash
git add package.json package-lock.json db.js test/db.test.js
git commit -m "feat: add database module with structural anonymity"
```

---

### Task 2: Auth & session API

**Files:**
- Create: `server.js` (createApp only — entry point comes in Task 4)
- Test: `test/api.test.js`

**Interfaces:**
- Consumes: `createDb`, `verifyPin` from `db.js` (Task 1).
- Produces (used by Tasks 3–5):
  - `createApp({db, rewrite})` → Hono app. `rewrite` is `async (text: string) => string`.
  - Routes this task: `POST /api/login`, `POST /api/logout`, `GET /api/me`, `GET /api/people` (people is unauthenticated — the login dropdown needs it).
  - Sessions are in-memory (Map token → personId); cookie name `session`, HttpOnly, SameSite=Lax, Path=/. Server restart logs everyone out (acceptable).

- [ ] **Step 1: Write the failing tests**

Create `test/api.test.js`:

```js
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
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test`
Expected: FAIL — `Cannot find module '../server.js'` (db tests still pass).

- [ ] **Step 3: Implement server.js (createApp with auth routes)**

```js
import { Hono } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import crypto from 'node:crypto';
import { verifyPin } from './db.js';

export function createApp({ db, rewrite }) {
  const app = new Hono();
  const sessions = new Map(); // token -> personId; in-memory, cleared on restart

  const requireAuth = async (c, next) => {
    const token = getCookie(c, 'session');
    const personId = token ? sessions.get(token) : undefined;
    if (!personId) return c.json({ error: 'unauthorized' }, 401);
    c.set('personId', personId);
    await next();
  };

  app.get('/api/people', (c) => c.json(db.getPeople()));

  app.post('/api/login', async (c) => {
    const { name, pin } = await c.req.json().catch(() => ({}));
    if (typeof name !== 'string' || typeof pin !== 'string' || !/^\d{4}$/.test(pin)) {
      return c.json({ error: 'login failed' }, 400);
    }
    const person = db.getPersonByName(name);
    if (!person) return c.json({ error: 'login failed' }, 401);
    if (person.pin_hash == null) {
      db.setPin(person.id, pin);
    } else if (!verifyPin(pin, person.pin_hash)) {
      return c.json({ error: 'login failed' }, 401);
    }
    const token = crypto.randomBytes(32).toString('hex');
    sessions.set(token, person.id);
    setCookie(c, 'session', token, { httpOnly: true, sameSite: 'Lax', path: '/' });
    return c.json({ id: person.id, name: person.name });
  });

  app.post('/api/logout', requireAuth, (c) => {
    sessions.delete(getCookie(c, 'session'));
    deleteCookie(c, 'session', { path: '/' });
    return c.json({ ok: true });
  });

  app.get('/api/me', requireAuth, (c) => c.json(db.getPersonById(c.get('personId'))));

  return app;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test`
Expected: PASS — 12 tests (7 db + 5 api).

- [ ] **Step 5: Commit**

```bash
git add server.js test/api.test.js
git commit -m "feat: add name+PIN auth with in-memory sessions"
```

---

### Task 3: Rewrite preview, send message, inbox API

**Files:**
- Modify: `server.js` (add three routes inside `createApp`, after `/api/me`)
- Test: `test/api.test.js` (append tests)

**Interfaces:**
- Consumes: `createApp({db, rewrite})` (Task 2); `db.insertMessage`, `db.getInbox`, `db.getPersonById` (Task 1).
- Produces (used by the frontend, Task 5):
  - `POST /api/rewrite` (auth) — `{text}` → `{rewritten}`; 400 if empty/over 2000 chars; 502 if the rewrite function throws. Nothing stored.
  - `POST /api/messages` (auth) — `{recipient_id, body}` → `{ok: true}`; validates body length and recipient existence.
  - `GET /api/inbox` (auth) — `[{body, date}]` for the logged-in person, newest first.

- [ ] **Step 1: Write the failing tests**

Append to `test/api.test.js`:

```js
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
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test`
Expected: FAIL — the six new tests fail with 404 responses (routes don't exist yet).

- [ ] **Step 3: Implement the routes**

In `server.js`, add inside `createApp` after the `/api/me` route:

```js
  const validBody = (s) => typeof s === 'string' && s.trim().length > 0 && s.length <= 2000;

  app.post('/api/rewrite', requireAuth, async (c) => {
    const { text } = await c.req.json().catch(() => ({}));
    if (!validBody(text)) return c.json({ error: 'message must be 1-2000 characters' }, 400);
    try {
      const rewritten = await rewrite(text);
      return c.json({ rewritten });
    } catch {
      return c.json({ error: 'rewrite failed' }, 502);
    }
  });

  app.post('/api/messages', requireAuth, async (c) => {
    const { recipient_id, body } = await c.req.json().catch(() => ({}));
    if (!validBody(body)) return c.json({ error: 'message must be 1-2000 characters' }, 400);
    if (!Number.isInteger(recipient_id) || !db.getPersonById(recipient_id)) {
      return c.json({ error: 'unknown recipient' }, 400);
    }
    db.insertMessage(recipient_id, body);
    return c.json({ ok: true });
  });

  app.get('/api/inbox', requireAuth, (c) => c.json(db.getInbox(c.get('personId'))));
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test`
Expected: PASS — 18 tests.

- [ ] **Step 5: Commit**

```bash
git add server.js test/api.test.js
git commit -m "feat: add rewrite preview, message send, and inbox API"
```

---

### Task 4: Claude rewrite module + server entry point

**Files:**
- Create: `rewrite.js`
- Create: `roster.json`
- Create: `README.md`
- Modify: `server.js` (append entry-point block at the bottom)

**Interfaces:**
- Consumes: `createApp` (Task 2), `createDb` (Task 1).
- Produces: `rewriteMessage(text: string): Promise<string>` from `rewrite.js`; a runnable server (`node server.js`).

No unit test for `rewrite.js` — it is a thin wrapper around the Claude SDK, exercised via the stubbed API tests and the live smoke check in Step 5. Do not write a test that mocks the SDK just to assert the mock.

- [ ] **Step 1: Create rewrite.js**

```js
import Anthropic from '@anthropic-ai/sdk';

const SYSTEM_PROMPT = `You rewrite anonymous feedback messages for an internal company event.

Rewrite the user's message so that:
- The tone is casual and friendly.
- Anything that could identify the writer is removed: catchphrases, unusual formatting or punctuation habits, and self-references that reveal their role or relationship (e.g. "as your manager", "since I sit next to you").
- The meaning and every specific feedback point are preserved. Do not censor, soften, or add content.
- The message stays in the same language(s) as the original (Thai stays Thai, English stays English, mixed stays mixed).

Reply with ONLY the rewritten message. No preamble, no quotes, no explanations.`;

const client = new Anthropic();

export async function rewriteMessage(text) {
  const response = await client.messages.create({
    model: 'claude-haiku-4-5',
    max_tokens: 8192,
    system: SYSTEM_PROMPT,
    messages: [{ role: 'user', content: text }],
  });
  const block = response.content.find((b) => b.type === 'text');
  if (!block) throw new Error('no text in rewrite response');
  return block.text.trim();
}
```

- [ ] **Step 2: Create roster.json**

Placeholder names — the organizer replaces these with the real team before the event:

```json
["Alice Example", "Bob Example", "Carol Example"]
```

- [ ] **Step 3: Add the entry point to server.js**

Append at the bottom of `server.js` (after `createApp`'s closing brace):

```js
// --- entry point (skipped when imported by tests) ---
const { fileURLToPath } = await import('node:url');
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { serve } = await import('@hono/node-server');
  const { serveStatic } = await import('@hono/node-server/serve-static');
  const fs = await import('node:fs');
  const { createDb } = await import('./db.js');
  const { rewriteMessage } = await import('./rewrite.js');

  if (!process.env.ANTHROPIC_API_KEY) {
    console.error('Missing ANTHROPIC_API_KEY environment variable.');
    process.exit(1);
  }
  const roster = JSON.parse(fs.readFileSync(new URL('./roster.json', import.meta.url), 'utf8'));
  const db = createDb('data.db', roster);
  const app = createApp({ db, rewrite: rewriteMessage });
  app.use('/*', serveStatic({ root: './public' }));
  serve({ fetch: app.fetch, port: 3000, hostname: '0.0.0.0' }, (info) => {
    console.log(`anon-message running on http://0.0.0.0:${info.port}`);
  });
}
```

Note: dynamic imports keep `rewrite.js` (which constructs an Anthropic client) out of the test import graph, so tests run without an API key. The static route is registered after API routes, so `/api/*` always wins.

- [ ] **Step 4: Run tests to verify nothing broke**

Run: `npm test`
Expected: PASS — 18 tests, no API key needed.

- [ ] **Step 5: Live smoke check of the rewrite (requires ANTHROPIC_API_KEY)**

Run: `ANTHROPIC_API_KEY=... node -e "import('./rewrite.js').then(async (m) => console.log(await m.rewriteMessage('As your manager, I think you did great work on the Q3 report!!!!')))"`
Expected: prints a casual rewrite that drops "As your manager" and the excess punctuation. If no key is available right now, defer this check to the final walkthrough (Task 5, Step 6) — do not skip it entirely.

- [ ] **Step 6: Create README.md**

```markdown
# anon-message

One-time internal app: send anonymous feedback to a colleague. Claude rewrites
each message into a casual tone so the sender can't be identified. Each person
reads their own inbox after logging in with their name + a self-set 4-digit PIN.

## Setup

1. Edit `roster.json` — one entry per person (display names).
2. `npm install`
3. `ANTHROPIC_API_KEY=sk-ant-... npm start`
4. Share `http://<your-lan-ip>:3000` with the team (find your IP with
   `ipconfig getifaddr en0` on macOS).

## Notes

- Data lives in `data.db` (SQLite). Delete it to reset everything.
- Sessions are in-memory: restarting the server logs everyone out (they just log in again).
- Forgotten PIN: `sqlite3 data.db "UPDATE people SET pin_hash = NULL WHERE name = 'Their Name'"` —
  their next login sets a new PIN.
- No sender identity, original message text, or IP addresses are ever stored.
```

- [ ] **Step 7: Commit**

```bash
git add rewrite.js roster.json README.md server.js
git commit -m "feat: add Claude rewrite module and server entry point"
```

---

### Task 5: Mobile-first frontend

**Files:**
- Create: `public/index.html`
- Create: `public/style.css`
- Create: `public/app.js`

**Interfaces:**
- Consumes: all `/api/*` routes from Tasks 2–3. Sends/receives JSON; session rides on the cookie automatically (same origin).
- Produces: the complete user-facing app.

No automated tests for the frontend (per spec: manual phone walkthrough). Verification steps below.

- [ ] **Step 1: Create public/index.html**

```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Anon Message</title>
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <header id="topbar" hidden>
    <nav>
      <button id="tab-send" class="tab active" type="button">Send</button>
      <button id="tab-inbox" class="tab" type="button">My inbox</button>
    </nav>
    <button id="logout-btn" type="button">Log out</button>
  </header>

  <main>
    <section id="view-login">
      <h1>Anon Message</h1>
      <p class="hint">Pick your name and enter your 4-digit PIN. First time here? The PIN you enter now becomes your PIN.</p>
      <label for="login-name">Name</label>
      <select id="login-name"></select>
      <label for="login-pin">PIN</label>
      <input id="login-pin" type="password" inputmode="numeric" maxlength="4" placeholder="4 digits" autocomplete="off">
      <button id="login-btn" class="primary" type="button">Enter</button>
      <p id="login-error" class="error" hidden></p>
    </section>

    <section id="view-send" hidden>
      <label for="send-to">To</label>
      <select id="send-to"></select>
      <label for="send-text">Your message</label>
      <textarea id="send-text" maxlength="2000" rows="6" placeholder="Write your feedback…"></textarea>
      <button id="preview-btn" class="primary" type="button">Preview</button>
      <div id="preview-box" hidden>
        <h2>Will be sent as:</h2>
        <p id="preview-text"></p>
        <div class="row">
          <button id="regen-btn" type="button">Regenerate</button>
          <button id="send-btn" class="primary" type="button">Send</button>
        </div>
      </div>
      <p id="send-status" hidden></p>
    </section>

    <section id="view-inbox" hidden>
      <div class="row space-between">
        <h2>My inbox</h2>
        <button id="refresh-btn" type="button">Refresh</button>
      </div>
      <ul id="inbox-list"></ul>
      <p id="inbox-empty" hidden>No messages yet.</p>
    </section>
  </main>
  <script src="app.js"></script>
</body>
</html>
```

- [ ] **Step 2: Create public/style.css**

```css
* { box-sizing: border-box; }
body {
  margin: 0;
  font-family: -apple-system, 'Segoe UI', Roboto, 'Noto Sans Thai', sans-serif;
  background: #f4f4f8;
  color: #1c1c28;
}
main { max-width: 480px; margin: 0 auto; padding: 16px; }
header {
  position: sticky;
  top: 0;
  display: flex;
  justify-content: space-between;
  align-items: center;
  background: #fff;
  border-bottom: 1px solid #e2e2ea;
  padding: 8px 12px;
}
header button { width: auto; margin: 0; }
.tab { background: none; border: none; padding: 10px 14px; font-size: 16px; border-radius: 8px; }
.tab.active { background: #ecebfb; font-weight: 600; }
#logout-btn { border: none; background: none; color: #666; }
h1 { font-size: 26px; margin: 24px 0 4px; }
h2 { font-size: 18px; margin: 12px 0 6px; }
label { display: block; margin-top: 12px; font-size: 14px; color: #555; }
select, input, textarea, button {
  font: inherit;
  width: 100%;
  padding: 12px;
  margin: 6px 0;
  border: 1px solid #ccc;
  border-radius: 10px;
  background: #fff;
}
textarea { resize: vertical; }
button { cursor: pointer; }
button.primary { background: #4f46e5; color: #fff; border: none; }
button:disabled { opacity: 0.5; }
.row { display: flex; gap: 8px; align-items: center; }
.row > button { flex: 1; }
.space-between { justify-content: space-between; }
.space-between > * { flex: initial; }
#refresh-btn { width: auto; }
.hint { color: #666; font-size: 14px; }
.error { color: #c0392b; }
#preview-box { background: #fff; border-radius: 12px; padding: 12px 16px; margin-top: 12px; }
#preview-text { white-space: pre-wrap; }
#inbox-list { list-style: none; padding: 0; margin: 8px 0; }
#inbox-list li {
  background: #fff;
  border-radius: 12px;
  padding: 12px 16px;
  margin: 10px 0;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
}
#inbox-list p { margin: 0 0 6px; white-space: pre-wrap; }
#inbox-list .date { color: #888; font-size: 13px; }
```

- [ ] **Step 3: Create public/app.js**

```js
const $ = (id) => document.getElementById(id);
let previewText = '';

async function api(path, opts = {}) {
  const res = await fetch(path, { headers: { 'content-type': 'application/json' }, ...opts });
  if (res.status === 401 && path !== '/api/login') {
    show('login');
    throw new Error('unauthorized');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'request failed');
  return data;
}

function show(view) {
  for (const v of ['login', 'send', 'inbox']) $('view-' + v).hidden = v !== view;
  $('topbar').hidden = view === 'login';
  $('tab-send').classList.toggle('active', view === 'send');
  $('tab-inbox').classList.toggle('active', view === 'inbox');
}

function fillSelect(sel, people, useName) {
  sel.replaceChildren(
    ...people.map((p) => {
      const o = document.createElement('option');
      o.value = useName ? p.name : String(p.id);
      o.textContent = p.name;
      return o;
    })
  );
}

function setStatus(msg) {
  $('send-status').textContent = msg;
  $('send-status').hidden = !msg;
}

function setBusy(busy, msg) {
  for (const id of ['preview-btn', 'regen-btn', 'send-btn']) $(id).disabled = busy;
  if (busy) setStatus(msg);
}

async function loadInbox() {
  const msgs = await api('/api/inbox');
  $('inbox-empty').hidden = msgs.length > 0;
  $('inbox-list').replaceChildren(
    ...msgs.map((m) => {
      const li = document.createElement('li');
      const p = document.createElement('p');
      p.textContent = m.body;
      const date = document.createElement('span');
      date.className = 'date';
      date.textContent = m.date;
      li.append(p, date);
      return li;
    })
  );
}

async function doRewrite() {
  const text = $('send-text').value.trim();
  if (!text) return;
  setBusy(true, 'Rewriting…');
  try {
    const { rewritten } = await api('/api/rewrite', {
      method: 'POST',
      body: JSON.stringify({ text }),
    });
    previewText = rewritten;
    $('preview-text').textContent = rewritten;
    $('preview-box').hidden = false;
    setStatus('');
  } catch {
    setStatus('Rewrite failed, please try again.');
  } finally {
    setBusy(false);
  }
}

$('login-btn').onclick = async () => {
  $('login-error').hidden = true;
  try {
    await api('/api/login', {
      method: 'POST',
      body: JSON.stringify({ name: $('login-name').value, pin: $('login-pin').value }),
    });
    $('login-pin').value = '';
    show('send');
  } catch {
    $('login-error').textContent = 'Login failed — wrong PIN?';
    $('login-error').hidden = false;
  }
};

$('logout-btn').onclick = async () => {
  try { await api('/api/logout', { method: 'POST' }); } catch {}
  show('login');
};

$('tab-send').onclick = () => show('send');
$('tab-inbox').onclick = () => { show('inbox'); loadInbox().catch(() => {}); };
$('refresh-btn').onclick = () => loadInbox().catch(() => {});
$('preview-btn').onclick = doRewrite;
$('regen-btn').onclick = doRewrite;

$('send-text').oninput = () => {
  $('preview-box').hidden = true; // edited text invalidates the previous preview
};

$('send-btn').onclick = async () => {
  setBusy(true, 'Sending…');
  try {
    await api('/api/messages', {
      method: 'POST',
      body: JSON.stringify({ recipient_id: Number($('send-to').value), body: previewText }),
    });
    $('send-text').value = '';
    $('preview-box').hidden = true;
    setStatus('Sent ✓');
  } catch {
    setStatus('Send failed, please try again.');
  } finally {
    setBusy(false);
  }
};

async function init() {
  const people = await api('/api/people');
  fillSelect($('login-name'), people, true);
  fillSelect($('send-to'), people, false);
  try {
    await api('/api/me');
    show('send');
  } catch {
    show('login');
  }
}

init();
```

- [ ] **Step 4: Run the automated tests once more**

Run: `npm test`
Expected: PASS — 18 tests (frontend adds none).

- [ ] **Step 5: Manual walkthrough (desktop browser)**

Run: `ANTHROPIC_API_KEY=... npm start`, open `http://localhost:3000`, and verify:

1. Login screen lists roster names; entering a 4-digit PIN as "Alice Example" logs in.
2. Send tab: pick "Bob Example", type a message with an identifying phrase ("as your manager…"), tap Preview — a casual rewrite appears without the identifying phrase.
3. Regenerate produces a different rewrite; Send shows "Sent ✓".
4. Editing the textarea hides the stale preview; Send is unreachable until a new Preview.
5. Log out, log in as "Bob Example" (new PIN) — inbox shows the message with a date and no sender info.
6. Wrong PIN for "Alice Example" shows the login error.
7. `sqlite3 data.db "SELECT * FROM messages"` shows only id, recipient_id, rewritten body, created_at.

- [ ] **Step 6: Manual walkthrough (phone)**

Open `http://<lan-ip>:3000` from a phone on the same Wi-Fi. Verify layout is single-column, controls are comfortably tappable, and the full send→inbox flow works.

- [ ] **Step 7: Commit**

```bash
git add public/
git commit -m "feat: add mobile-first frontend"
```

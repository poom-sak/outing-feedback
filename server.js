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

  return app;
}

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
  const port = Number(process.env.PORT) || 3939;
  serve({ fetch: app.fetch, port, hostname: '0.0.0.0' }, (info) => {
    console.log(`anon-message running on http://0.0.0.0:${info.port}`);
  });
}

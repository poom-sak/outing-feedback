import { Hono } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import crypto from 'node:crypto';
import { hashPin, verifyPin } from './db.js';
import { generateKeyPair, newSalt, wrapPrivateKey, unwrapPrivateKey, encryptFor, decryptWith } from './cryptobox.js';

export const MBTI_TYPES = [
  'ISTJ', 'ISFJ', 'INFJ', 'INTJ', 'ISTP', 'ISFP', 'INFP', 'INTP',
  'ESTP', 'ESFP', 'ENFP', 'ENTP', 'ESTJ', 'ESFJ', 'ENFJ', 'ENTJ',
];

export function createApp({ db, rewrite }) {
  const app = new Hono();
  const sessions = new Map(); // token -> {personId, privKey}; in-memory, cleared on restart

  const requireAuth = async (c, next) => {
    const token = getCookie(c, 'session');
    const session = token ? sessions.get(token) : undefined;
    if (!session) return c.json({ error: 'unauthorized' }, 401);
    c.set('personId', session.personId);
    c.set('privKey', session.privKey);
    await next();
  };

  // creates the person's keypair, wrapped with their PIN; returns the private key
  const enroll = (personId, pin) => {
    const { publicKey, privateKey } = generateKeyPair();
    const keySalt = newSalt();
    db.setCredentials(personId, {
      pinHash: hashPin(pin),
      pubKey: publicKey,
      encPrivKey: wrapPrivateKey(privateKey, pin, keySalt),
      keySalt,
    });
    return privateKey;
  };

  app.get('/api/people', (c) => c.json(db.getPeople()));

  app.post('/api/login', async (c) => {
    const { name, pin } = await c.req.json().catch(() => ({}));
    if (typeof name !== 'string' || typeof pin !== 'string' || !/^\d{4}$/.test(pin)) {
      return c.json({ error: 'login failed' }, 400);
    }
    const person = db.getPersonByName(name);
    if (!person) return c.json({ error: 'login failed' }, 401);
    let privKey;
    if (person.pin_hash == null) {
      privKey = enroll(person.id, pin);
    } else if (!verifyPin(pin, person.pin_hash)) {
      return c.json({ error: 'login failed' }, 401);
    } else if (person.enc_priv_key == null) {
      privKey = enroll(person.id, pin); // account created before encryption existed
    } else {
      try {
        privKey = unwrapPrivateKey(person.enc_priv_key, pin, person.key_salt);
      } catch {
        return c.json({ error: 'login failed' }, 401);
      }
    }
    const token = crypto.randomBytes(32).toString('hex');
    sessions.set(token, { personId: person.id, privKey });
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
    const { recipient_id, body, mbti } = await c.req.json().catch(() => ({}));
    if (!validBody(body)) return c.json({ error: 'message must be 1-2000 characters' }, 400);
    if (!Number.isInteger(recipient_id) || !db.getPersonById(recipient_id)) {
      return c.json({ error: 'unknown recipient' }, 400);
    }
    if (mbti != null && !MBTI_TYPES.includes(mbti)) {
      return c.json({ error: 'invalid MBTI type' }, 400);
    }
    const pubKey = db.getPublicKey(recipient_id);
    if (!pubKey) return c.json({ error: 'recipient has not logged in yet' }, 400);
    db.insertMessage(recipient_id, encryptFor(pubKey, body), mbti ?? null);
    return c.json({ ok: true });
  });

  app.get('/api/inbox', requireAuth, (c) => {
    const privKey = c.get('privKey');
    const rows = db.getInbox(c.get('personId')).map(({ body, date }) => {
      try {
        return { body: decryptWith(privKey, body), date };
      } catch {
        return { body: '[unreadable message]', date };
      }
    });
    return c.json(rows);
  });

  // aggregate MBTI counts assigned to the logged-in person; not linked to
  // individual messages so a type cannot be traced to a specific message
  app.get('/api/mbti', requireAuth, (c) => c.json(db.getMbtiCounts(c.get('personId'))));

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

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
      pin_hash TEXT,
      pub_key TEXT,
      enc_priv_key TEXT,
      key_salt TEXT
    );
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY,
      recipient_id INTEGER NOT NULL REFERENCES people(id),
      body TEXT NOT NULL,
      mbti TEXT,
      created_at TEXT NOT NULL
    );
  `);
  // migrate databases created before message encryption existed
  for (const col of ['pub_key', 'enc_priv_key', 'key_salt']) {
    try {
      db.exec(`ALTER TABLE people ADD COLUMN ${col} TEXT`);
    } catch {
      // column already exists
    }
  }
  // migrate databases created before the MBTI column existed
  try {
    db.exec('ALTER TABLE messages ADD COLUMN mbti TEXT');
  } catch {
    // column already exists
  }
  const seed = db.prepare('INSERT OR IGNORE INTO people (name) VALUES (?)');
  for (const name of rosterNames) seed.run(name);

  return {
    getPeople() {
      return db
        .prepare('SELECT id, name, (pub_key IS NOT NULL) AS ready FROM people ORDER BY name')
        .all();
    },
    getPersonByName(name) {
      return db
        .prepare('SELECT id, name, pin_hash, pub_key, enc_priv_key, key_salt FROM people WHERE name = ?')
        .get(name);
    },
    getPersonById(id) {
      return db.prepare('SELECT id, name FROM people WHERE id = ?').get(id);
    },
    getPublicKey(id) {
      return db.prepare('SELECT pub_key FROM people WHERE id = ?').get(id)?.pub_key ?? null;
    },
    setCredentials(id, { pinHash, pubKey, encPrivKey, keySalt }) {
      db.prepare('UPDATE people SET pin_hash = ?, pub_key = ?, enc_priv_key = ?, key_salt = ? WHERE id = ?')
        .run(pinHash, pubKey, encPrivKey, keySalt, id);
    },
    insertMessage(recipientId, body, mbti = null) {
      db.prepare('INSERT INTO messages (recipient_id, body, mbti, created_at) VALUES (?, ?, ?, ?)')
        .run(recipientId, body, mbti, new Date().toISOString().slice(0, 10));
    },
    getInbox(recipientId) {
      return db
        .prepare(
          "SELECT body, substr(created_at, 1, 10) AS date FROM messages WHERE recipient_id = ? ORDER BY id DESC"
        )
        .all(recipientId);
    },
    // aggregate MBTI counts for a recipient; intentionally NOT joined to
    // individual messages so a type can't be mapped back to a message
    getMbtiCounts(recipientId) {
      return db
        .prepare(
          'SELECT mbti, COUNT(*) AS count FROM messages WHERE recipient_id = ? AND mbti IS NOT NULL GROUP BY mbti ORDER BY count DESC, mbti'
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

import { rmSync } from 'node:fs';

// Deletes the SQLite database and its WAL sidecar files. The next server start
// re-creates the schema and re-seeds the roster (company members) from
// roster.json, so this leaves the DB in its clean init state: people with names
// only, no messages, no login credentials.
const DB = 'data.db';
for (const file of [DB, `${DB}-shm`, `${DB}-wal`, `${DB}-journal`]) {
  rmSync(file, { force: true });
}
console.log('Database cleared. Roster will be re-seeded on next start.');

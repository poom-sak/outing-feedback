# anon-message

One-time internal app: send anonymous feedback to a colleague. Claude rewrites
each message into a casual tone so the sender can't be identified. Each person
reads their own inbox after logging in with their name + a self-set 4-digit PIN.

## How to use it (TL;DR)

1. Put the `.env` file (I'll send it to you) in the project root.
2. `bun install`, then `bun start` (or `bun start:fresh` to reset the DB and start clean).
3. Open the link it prints (e.g. `http://<lan-ip>:3939`).
4. Log in: pick your name, set a 4-digit PIN (first login sets it — remember it, there's no reset).
5. To send: pick a colleague, type your feedback, send. Claude rewrites it into a casual tone so you stay anonymous.
6. To read: open your inbox to see messages others sent you.

> Note: you need to log in at least once before anyone can send you a message (logging in creates your encryption key).

## Setup

1. Edit `roster.json` — one entry per person (display names).
2. `npm install`
3. Put your key in `.env` (a line like `ANTHROPIC_API_KEY=sk-ant-...`), then `npm start` — or run `ANTHROPIC_API_KEY=sk-ant-... npm start` directly.
4. Share `http://<your-lan-ip>:3939` with the team (find your IP with
   `ipconfig getifaddr en0` on macOS).

## Notes

- Data lives in `data.db` (SQLite). Delete it to reset everything.
- Sessions are in-memory: restarting the server logs everyone out (they just log in again).
- **Messages are stored encrypted per recipient** (X25519 + AES-256-GCM, key unlocked by their
  PIN). Even with direct access to `data.db` you can only see ciphertext. A person must log in
  once (creating their key) before anyone can send to them.
- **Forgotten PIN now destroys that person's messages** — the key is derived from the PIN, so
  there is no recovery. Reset with:
  `sqlite3 data.db "UPDATE people SET pin_hash=NULL, pub_key=NULL, enc_priv_key=NULL, key_salt=NULL WHERE name='Their Name'; DELETE FROM messages WHERE recipient_id=(SELECT id FROM people WHERE name='Their Name');"`
  — their next login sets a new PIN and a fresh key.
- Honest limit: a 4-digit PIN can be brute-forced offline by someone with the DB file and
  effort. This protects against casual reading, not a determined attacker.
- No sender identity, original message text, or IP addresses are ever stored.

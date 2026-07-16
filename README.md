# anon-message

One-time internal app: send anonymous feedback to a colleague. Claude rewrites
each message into a casual tone so the sender can't be identified. Each person
reads their own inbox after logging in with their name + a self-set 4-digit PIN.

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

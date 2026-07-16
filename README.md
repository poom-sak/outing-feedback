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
- Forgotten PIN: `sqlite3 data.db "UPDATE people SET pin_hash = NULL WHERE name = 'Their Name'"` —
  their next login sets a new PIN.
- No sender identity, original message text, or IP addresses are ever stored.

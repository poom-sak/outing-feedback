# Anon Message — Design Spec

**Date:** 2026-07-16
**Status:** Approved by Sakchai
**Purpose:** One-time internal company event. Everyone can send anonymous feedback messages to a chosen colleague. Claude rewrites each message into a casual tone that hides the sender's writing style. Each person can read the feedback sent to them.

Guiding principle: lean and disposable. Built for one event, then thrown away.

## Overview

A single Node.js server on the organizer's laptop, reachable over office Wi-Fi at `http://<lan-ip>:3000`. Mobile-first web UI (phones are the primary client). SQLite file for storage. Claude API (Haiku 4.5) for message rewriting, called server-side.

## User flows

### Login
- Dropdown of names from the roster.
- First visit: person sets a 4-digit PIN (stored hashed).
- Later visits: enter PIN to log in.
- Session kept in an HTTP cookie (signed session token, valid for the event duration).
- Known accepted risk: someone could claim another person's name before they first log in. Acceptable for a small trusted group.

### Send a message
1. Pick a target person (dropdown; sending to yourself is allowed — no reason to block it).
2. Type the message (1–2,000 chars).
3. Tap **Preview** → server calls Claude → rewritten casual version shown.
4. Sender can **Regenerate** (new rewrite) or **Send**.
5. On send, only the rewritten text + recipient are stored. The original text is never persisted.

### Read inbox
- List of messages addressed to the logged-in person, newest first.
- Shows rewritten body and received **date only** (no time) to make timing correlation harder.
- No sender information exists to display.
- Refresh button (no realtime/websockets).

### Navigation
Two tabs — **Send** and **My inbox** — plus a logout link.

## Anonymity model (structural)

The system never stores anything that could identify a sender:
- No sender id column in `messages`.
- Original (pre-rewrite) text never written to disk or logs.
- No IP address logging.
- Claude rewrite strips identifying writing style.
- Send time is stored at day precision only (YYYY-MM-DD) — the precise timestamp never touches disk.

De-anonymization is impossible from the data because the data doesn't exist — not because access is restricted.

## Message encryption at rest (added 2026-07-16, user-approved)

Message bodies are encrypted per recipient so the DB owner cannot read them:
- On first login (PIN creation), the server generates an X25519 keypair; the public key is stored plaintext, the private key is stored AES-256-GCM-encrypted with an scrypt key derived from the PIN (`people.pub_key`, `people.enc_priv_key`, `people.key_salt`).
- Sends encrypt the rewritten text to the recipient's public key (ephemeral ECDH + HKDF-SHA256 + AES-256-GCM); `messages.body` holds only ciphertext.
- On login, the PIN unwraps the private key, which lives only in the in-memory session; the inbox decrypts server-side per request.
- A person must log in once before they can receive messages; the UI filters the recipient dropdown accordingly (`ready` flag on `GET /api/people`).
- Accepted limits (user sign-off): 4-digit PINs are offline-brute-forceable by a determined admin; a forgotten PIN destroys that person's messages (no recovery); plaintext transits the server at send and read time — the protection is for data at rest.

## Data model (SQLite)

```sql
CREATE TABLE people (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  pin_hash TEXT           -- NULL until first login
);

CREATE TABLE messages (
  id INTEGER PRIMARY KEY,
  recipient_id INTEGER NOT NULL REFERENCES people(id),
  body TEXT NOT NULL,      -- rewritten text only
  created_at TEXT NOT NULL -- date only (YYYY-MM-DD); precise send time is never stored
);
```

Roster is defined in `roster.json` (array of names). Server seeds `people` from it on startup (inserts new names; never deletes).

## API

All JSON, served by the same process that serves the static UI.

| Endpoint | Auth | Behavior |
|---|---|---|
| `POST /api/login` | — | `{name, pin}`. If person has no `pin_hash`, sets it (first-time). Otherwise verifies. Returns session cookie. Generic error on mismatch. |
| `POST /api/logout` | session | Clears session cookie. |
| `GET /api/people` | — | Roster (`id`, `name`) for dropdowns. Unauthenticated: the login screen needs the name list before a session exists. The roster is not secret within the office. |
| `GET /api/me` | session | Current person (for UI state). |
| `POST /api/rewrite` | session | `{text}` → Claude rewrite → `{rewritten}`. Nothing stored. |
| `POST /api/messages` | session | `{recipient_id, body}` → insert. `body` is the previewed rewrite the client sends back. |
| `GET /api/inbox` | session | Messages where `recipient_id` = logged-in person: `{body, date}`, newest first. |

Note: the server cannot verify that `body` in `POST /api/messages` actually came from a Claude rewrite (client could bypass preview via curl). Accepted for a trusted internal one-time event; enforcing it server-side (rewrite-and-store in one call) was traded away for the preview/regenerate UX.

## Claude rewrite

- Model: `claude-haiku-4-5` (fast, cheap; short rewrite task).
- API key from `ANTHROPIC_API_KEY` env var, server-side only.
- Prompt requirements:
  - Rewrite in a casual, friendly tone.
  - Remove identifying style: catchphrases, formatting habits, punctuation quirks, role self-references ("as your manager…").
  - Keep the sender's language (Thai stays Thai, English stays English, mixed stays mixed).
  - Preserve the meaning; no filtering or softening of content (per organizer's choice).
  - Output only the rewritten message, no preamble.
- Failure → HTTP error → UI shows "Rewrite failed, please try again." A message is never sent un-rewritten.

## Stack & file layout

- Node.js, Hono (HTTP + static files), better-sqlite3, @anthropic-ai/sdk. No build step.

```
anon-message/
  server.js          # Hono app: API routes, session handling, static serving
  db.js              # SQLite setup, seeding from roster.json, queries
  rewrite.js         # Claude API call + prompt
  roster.json        # ["Name One", "Name Two", ...] — organizer edits this
  public/
    index.html       # single page: login / send / inbox views
    app.js           # vanilla JS SPA logic
    style.css        # mobile-first styles
  data.db            # created at runtime (gitignored)
```

Run: `ANTHROPIC_API_KEY=sk-... node server.js` → serves on `0.0.0.0:3000`.

## Error handling

- Claude API failure: 502 to client, retry-able; original text stays in the textarea.
- Wrong PIN: generic "login failed" (no user enumeration). No lockout.
- Validation: message 1–2,000 chars; recipient must exist; reject otherwise with 400.
- Unauthenticated API calls: 401 → UI returns to login view.

## Testing

- API tests (node:test + fetch against a test instance, Claude call stubbed):
  - First-time PIN set, then correct/incorrect PIN login.
  - Inbox scoping: person A cannot fetch person B's messages.
  - Anonymity: stored message rows contain no sender-related data.
  - Validation limits.
- Manual phone walkthrough for UI/responsiveness.

## Out of scope (YAGNI)

- Admin UI, message editing/deleting, read receipts, notifications, realtime updates, rate limiting, HTTPS (LAN event), account recovery (organizer can null a `pin_hash` manually via sqlite3 if someone forgets).

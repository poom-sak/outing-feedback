# Design: optional sender name, MBTI, and rewrite choice

Date: 2026-07-16

## Goal

Extend the anonymous message app with three sender-controlled options:

1. **Show or hide name** — sender may attach their name to a message. Default: hidden.
2. **Send without the AI rewriter** — sender may send their original text instead of the anonymized version.
3. **MBTI for the receiver** — sender may tag the message with an MBTI type they assign to the recipient. Optional. Shown to the recipient **only as an aggregate count per type** (e.g. "INTJ ×3"), never linked to a specific message — the recipient cannot map a type back to a message.

Sending multiple messages is intentionally allowed (unchanged).

## Data model (`db.js`)

Add one **plaintext, nullable** column to `messages`:

```
mbti TEXT   -- NULL means "not specified"; otherwise one of the 16 MBTI types
```

Added via the existing idempotent `ALTER TABLE messages ADD COLUMN mbti TEXT` migration
(same pattern already used for the key columns), so an existing `data.db` upgrades in place.

The **sender name is not a column.** It is encrypted into the message payload, preserving the
current property that the DB at rest reveals nothing about message content or authorship.

### Message envelope

Today `encryptFor(pubKey, body)` encrypts a plain string. The plaintext becomes a JSON envelope:

```json
{ "from": "Palm", "text": "the message" }
```

- `from`: the sender's own name when they chose to show it, otherwise `null`.
- `text`: the message body (original or anonymized — the server does not distinguish).

On decrypt, `JSON.parse` the result. If parsing fails, or the parsed value is not an object with a
string `text`, treat the entire decrypted string as `text` with `from: null`. This keeps **legacy
messages** (encrypted as plain strings before this change) readable.

## API (`server.js`)

### `POST /api/messages`

Accepts `{ recipient_id, body, show_name, mbti }`.

- `body`: validated 1–2000 chars (unchanged).
- `show_name`: boolean. When true, the server looks up the **sender's own** name from the
  authenticated `personId` — it never trusts a client-supplied name — and sets `from`. Otherwise
  `from` is `null`.
- `mbti`: `null`/absent, or one of the 16 valid types (`ISTJ ISFJ INFJ INTJ ISTP ISFP INFP INTP
  ESTP ESFP ENFP ENTP ESTJ ESFJ ENFJ ENTJ`). Any other value → `400`.
- Encrypts the envelope for the recipient and inserts with `mbti`.

### `GET /api/inbox`

Returns `{ body, from, date }` per message. `from` may be `null`. **No per-message MBTI** — see
`/api/mbti`. Undecryptable rows fall back to `{ body: '[unreadable message]', from: null, date }`.

### `GET /api/mbti`

Returns aggregate MBTI counts assigned to the logged-in person:
`[{ mbti, count }, …]`, ordered by count desc then type, types with zero count omitted. Deliberately
not joined to messages, so a type cannot be traced to a specific message.

### `/api/rewrite`

**Unchanged.** The original-vs-generated choice lives entirely in the frontend; the server encrypts
whatever `body` it is handed.

## Frontend (`public/`)

Send view gains, near the message box:

- **MBTI for them** `<select>` — first option `— none —` (value `""`, default), then the 16 types.
- **Show my name** checkbox — default **unchecked** (name hidden).

Preview box gains a version choice:

```
Will be sent as:
( ) Original            <- what you typed
(o) Anonymized (AI)     <- rewritten, default
[ selected text shown here ]
[ Regenerate ]   [ Send ]
```

- Preview still calls `/api/rewrite` once to produce the anonymized option.
- Selecting **Original** is how the sender skips the rewriter.
- If `/api/rewrite` fails, Original remains selectable so a send is always possible.
- Send transmits the selected text as `body`, plus `show_name` and `mbti` (empty string → omit/null).

Inbox renders a `from Name` line when present. Above the message list, a "How people typed you"
summary shows MBTI badges with counts (`INTJ ×3`), hidden when there are none. Anonymous messages
look exactly as they do today.

## Testing

Extend the existing `node:test` suites:

- **db.test.js**: `mbti` column present after migration; `getMbtiCounts` aggregates by type, ignores
  nulls, orders by count, and is scoped to the recipient.
- **envelope** (in api.test.js): encode/decode `{from,text}`; legacy plain-string decrypts to
  `{from:null, text:<string>}`.
- **api.test.js**: name shown → recipient inbox `from` is the sender's session name (client-supplied
  name ignored); hidden → `from` null; invalid MBTI → 400; `GET /api/mbti` aggregates counts and
  inbox never exposes per-message `mbti`.

## Out of scope (YAGNI)

- No `sender_name` DB column, no per-message audience rules beyond the recipient.
- No free-text MBTI; fixed list only.
- No dedup / rate-limit on repeated sends.

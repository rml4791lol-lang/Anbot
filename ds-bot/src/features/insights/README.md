# Runtime insights

Anbot's own record of how its work went: one line per finished turn, one digest per day,
and three bounded reads. This module answers "what broke, where, and with what numbers"
about Anbot itself, from inside Anbot.

## What it owns

- **The turn ledger** (`host/recorder.js`): one appended line per finished turn of a Bot
  Session and one per correction signal, written from events the host already saw, so
  neither costs a model call.

  ```text
  <home>/insights/turns-<YYYY-MM-DD>.jsonl
  ```

  A turn line holds twelve fields and nothing else: `at`, `day`, `bot`, `sid`, `ms`, `out`
  (`ok`/`failed`/`cancelled`), `code`, `model`, `tin`, `tout`, `ctx`, `tools`; a correction
  line holds `at`, `day`, `bot`, `sid`, `corr` (`explicit`/`resend`/`abandon`). Every
  string goes through the diagnostics' own cleaner (`features/feedback/host.js`), so a key,
  a token or the home folder cannot reach the file. No message text, no prompt, no tool
  argument and no file path is written, because a model reads this ledger.
- **The daily digest** (`host/digest.js`): `<home>/insights/digest-<YYYY-MM-DD>.json`,
  rebuilt from the ledger on every call. It is a cache, never a source: when the digest and
  the ledger disagree, the ledger wins. It carries turns, ok/failed/cancelled, stuck turns,
  the slowest turn, the fullest context, failures by code, corrections by kind, diagnostics
  counts, and `quota: { known: false }` — quota is not collected anywhere locally, and a
  zero would read like "plenty left".
- **The three reads** (`host/read.js`, on `rt.insightsView`): `summary`, `expand`
  (`{ target: 'bot'|'session', id, level: 1|2 }`, 20 or 50 rows, newest first) and `raw`
  (`{ kind: 'turns'|'digest'|'diagnostics', from, limit }`) — `raw` returns where the files
  are and how big they are, never their content, because raw records are for export or
  "open folder", not for browsing.
- **Nothing else.** This module stores no state, makes no decisions, and no other module's
  data lives here.

## The switch, and the two states

The feature is `anbot:insights`, on the plugins page, per-Bot capable.

| State | Page | Bot-side reads | Recording |
|---|---|---|---|
| On (default) | shown | shown | on |
| Off | gone (an empty answer says so) | gone | **still on** |

**Switched off, the page and the Bot-side reads disappear; the recorder keeps writing.**
That is deliberate: the ledger is the record of what went wrong, and a switch that erased
it would be a trap. The history is therefore still there when the feature is switched back
on. Anyone who reads the switch as "stop keeping records" is wrong, and this paragraph is
the place that says so.

## Data lifetime and bounds

- One file per day, both for turns and for digests. Files older than **30 days** are
  removed when the day rolls over (`TURN_KEEP_DAYS`, `DIGEST_KEEP_DAYS`).
- One day's turn file stops at **8 MiB** and warns once; a ledger may not grow without a
  bound, even inside one day.
- A line that cannot be written is warned and the turn goes on, the same discipline the
  star-fold ledger keeps. A line that cannot be read is skipped, so one bad row never hides
  the others.
- A read takes at most 5000 rows from a day file and at most 50 rows per expand.

## What a Bot may and may not see

A private Bot's rows are visible to the user, whose Bot it is, and hidden from other Bots.
The `reader` argument (`'user'` by default, `'bot'`) picks the rule, and the rule itself is
`privacy.js`'s own (`rt.isPrivate`, `rt.isProtectedBot`), not a second one invented here.

Nothing in this module is writable through a read: `insightsView` has three read functions
and no write. Any repair still goes through the tools that own it (`delegate_work`,
`task_start`, `note_bot`), so permissions, switches and the API audit keep applying.

## Layout

```text
features/insights/
├── host.js              public entry; other modules import only from here
├── host/recorder.js     the turn ledger: append, rotate, read
├── host/digest.js       the daily digest: build from the ledger, cache it
├── host/read.js         summary / expand / raw, all bounded
└── README.md
```

## Maintenance

| | |
|---|---|
| Module id | `anbot:insights` |
| Owner | Anbot maintainer (the 负责人 for this line) |
| Upstream | none — written here, no package |
| DSH surface | `session/event` (`turn/end`), `rt.diagnostics.entries()`, `rt.featureEnabled` |
| Acceptance | `node --test test/insights.test.js`, `npm run lint` |
| Last verified | 2026-12-10 |

## Not in this round

The summary page, the storage page wiring and the workbench card belong to the interface
line. `status_digest` and `runtime_read` (the Bot-side summary tools), UI-event capture,
a unified `{target, level, cursor, limit}` contract, a ledger index and hooks forwarding are
the next round; this module's reads are what those will build on.

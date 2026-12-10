# Anonymous usage counts

Decided 2026-11-29. Anbot sends one anonymous ping a day, on by default, so releases can
be judged from evidence: which versions run, on what systems, and which known failure
codes actually happen. It is a count, not a report: nothing a user wrote or named ever
leaves the computer.

## What a ping carries

| Field | Value | Sent as |
|---|---|---|
| `id` | Random UUID v4, made on this computer the first time anything reports | `8-4-4-4-12` hex |
| `app` | Desktop app version, else `none` | version string |
| `anbot` | This plugin's version | version string |
| `dsh` | The DSH release the plugin runs on | version string |
| `os`, `arch` | `process.platform`, `process.arch` (`darwin`, `win32`, `arm64` …) | short name |
| `locale` | Language part of the machine locale only (`zh-CN` → `zh`) | 2–3 letters |
| `day` | UTC date, never a time | `YYYY-MM-DD` |
| `usage` | Bots, groups, today's Bot turns | buckets `0`, `1-5`, `6-20`, `20+` |
| `update` | Last update phase (`idle`, `installing`, `installed`, `updated`, `failed`, `none`) | word |
| `counts` | Today's diagnostics per error code, from a closed list in `telemetry.js` | `{ "AUTH": 3 }` |

Refused by design: chat or Bot text, Bot names and instructions, file paths, host and user
names, keys and tokens, model keys, network addresses, and every error message body. An
error code outside the list is dropped, not sent under a made-up name.

## When it sends

At most once a day per install: ten minutes after start, then on a five-minute tick. The
first send of a UTC day marks that day in `<home>/telemetry.json`, so a restart does not
send again. A send has a five-second timeout; a failure is dropped and not retried for
three hours, so an offline computer costs a few requests a day, never a storm. The endpoint
is `${TELEMETRY_BASE}/v1/ping` with `TELEMETRY_BASE = https://relay.an520.fun/anbot-tel`;
`ANBOT_TELEMETRY_URL` replaces the base (tests and benches point it at a refused local
port). `ANBOT_TELEMETRY=0` and the `telemetry: false` config force reporting off.

## The switch

**Settings → About Anbot → Help improve Anbot** holds the one switch, **Send anonymous
usage and error counts**, on by default; its note says the counts are used only to improve
Anbot, and for nothing else. Turning it off:

- aborts a request already on the wire and waits for it to end;
- sends nothing afterwards, even a payload that was being built when the switch flipped;
- deletes the install id and the day's turn count from `telemetry.json`, keeping the day's
  sent marker so off-then-on the same day does not send twice.

Turning it back on reports under a new id: the old one is gone, and nothing kept earlier
can be joined to the new one. `anonymousId()` returns `null` while reporting is off and
never mints one then; F1's counts, F1c's traces and F3's feedback all share this one id.

## The receiver

`telemetry/` is a small Node (≥22.18) HTTP service over SQLite (`node:sqlite`), deployed
beside the Relay Server. Caddy's `handle_path /anbot-tel/*` strips the prefix and proxies
to it, so relay's own `/v1/*` (new-api) is never shadowed.

- `POST /v1/ping`: strict whitelist (exact keys, 4 KB body, known codes, buckets, a day
  within one day of UTC today), one row per `id` + `day` (upsert), answers `204`.
- `GET /v1/summary`: `Authorization: Bearer $ADMIN_TOKEN`, the last 30 days of active
  installs, version/OS/language/update distributions, usage buckets and error totals.
- No address is read or stored: not `CF-Connecting-IP`, not `X-Forwarded-For`, not the
  socket peer.

## Retention

Rows older than 180 days, and any future-dated row, are deleted by an in-process sweep at
start and every six hours. The summary is aggregate only; the switch off deletes this
install's id on this computer, not history already received.

## Deliberately not collected

Tokens used, model names, costs, session counts, feature flags, crash dumps, screenshots,
timings faster than a day, and any free text. Each would either identify the user or turn
the count into a report.

## Changes

2026-11-29: the switch moved to Settings → About Anbot, on by default; the note now says it is used only to improve Anbot (user decision).

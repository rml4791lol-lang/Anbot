# Anbot telemetry receiver

A small Node service that receives the anonymous daily ping from Anbot (Settings →
Privacy) and keeps the counts in SQLite. It runs on the same server as the Relay Server,
behind Caddy at `https://relay.an520.fun/anbot-tel/`.

| Route | Who may call it | What it does |
|---|---|---|
| `POST /v1/ping` | Any Anbot (rate limited) | Reads one ping against the strict whitelist (body ≤ 4 KB, exact keys, known error codes, buckets), upserts one row per install id and UTC day, answers `204` with no body. A bad field is `400`, too large `413`, not JSON `415`, over the minute's budget, past the day's new ids or past the day's new rows `429`. |
| `GET /v1/summary` | `Authorization: Bearer $ADMIN_TOKEN` | The last 30 days: active installs, version/OS/language/update distributions, usage buckets and error-code totals, all aggregated in SQL. `401` without the token, `503` when the server has none. |
| `GET /healthz` | anyone | `ok`, for Caddy or systemd checks. |

The endpoint carries no account, so it is limited without looking at who asks: a
process-wide token bucket and a daily cap on distinct ids, both settable by environment
variables. Nothing is stored that identifies the computer: no address is read (`CF-Connecting-IP`,
`X-Forwarded-For` and the socket peer are all ignored), and there is no client field
besides the random install id Anbot makes locally. Rows older than 180 days are deleted by
an in-process sweep every 6 hours and at start.

## Run

Needs Node 22.18 or newer (it uses the built-in `node:sqlite`; nothing else is required
beyond the TypeScript dev dependency for `npm run typecheck`).

```sh
cd telemetry
npm ci
TELEMETRY_DATA_DIR=/var/lib/anbot-telemetry ADMIN_TOKEN='<long random string>' PORT=8788 npm start
```

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `8788` | Listen port. |
| `HOST` | `127.0.0.1` | Listen address; keep it on loopback and let Caddy in front. |
| `TELEMETRY_DATA_DIR` | `./data` | Where `telemetry.sqlite` (with `-wal` and `-shm`) lives. |
| `ADMIN_TOKEN` | unset | The summary's bearer token. Unset means the summary answers `503`; nothing else changes. |
| `TELEMETRY_SUMMARY_DAYS` | `30` | Days the summary aggregates, 1 to 180. |
| `TELEMETRY_RATE_PER_MINUTE` | `600` | Requests the whole process accepts a minute, burst included; more answer `429`. |
| `TELEMETRY_NEW_IDS_PER_DAY` | `50000` | Distinct pinging ids one UTC day takes; an id already counted still updates. |
| `TELEMETRY_NEW_ROWS_PER_DAY` | `50000` | New `(id, day)` rows one UTC day takes; an existing row still updates. |

Make the token with `openssl rand -base64 32`. Keep it out of the repository and out of
shell history where possible (a mode-0600 `EnvironmentFile` below does that).

## systemd

`/etc/systemd/system/anbot-telemetry.service`:

```ini
[Unit]
Description=Anbot telemetry receiver
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=anbot
Group=anbot
WorkingDirectory=/opt/anbot/telemetry
EnvironmentFile=/etc/anbot-telemetry.env
ExecStart=/usr/bin/node server/main.ts
Restart=always
RestartSec=5
NoNewPrivileges=yes
PrivateTmp=yes
ProtectSystem=strict
ProtectHome=yes
ReadWritePaths=/var/lib/anbot-telemetry

[Install]
WantedBy=multi-user.target
```

`/etc/anbot-telemetry.env` (mode 0600, owner root):

```sh
PORT=8788
HOST=127.0.0.1
TELEMETRY_DATA_DIR=/var/lib/anbot-telemetry
ADMIN_TOKEN=<openssl rand -base64 32>
# Optional: the abuse limits, at their defaults here.
TELEMETRY_RATE_PER_MINUTE=600
TELEMETRY_NEW_IDS_PER_DAY=50000
TELEMETRY_NEW_ROWS_PER_DAY=50000
```

```sh
sudo useradd --system --home /var/lib/anbot-telemetry --shell /usr/sbin/nologin anbot
sudo install -d -o anbot -g anbot /var/lib/anbot-telemetry
sudo systemctl daemon-reload && sudo systemctl enable --now anbot-telemetry
```

## Caddy

The Relay Server already owns `relay.an520.fun`; the telemetry routes sit under
`/anbot-tel/*` and go to this service, everything else stays where it was.
The prefix is stripped, so the service sees `/v1/ping` and `/v1/summary`; relay's own
`/v1/*` (new-api) is never shadowed:

```caddy
relay.an520.fun {
	handle_path /anbot-tel/* {
		reverse_proxy 127.0.0.1:8788
	}
	handle {
		reverse_proxy 127.0.0.1:8787
	}
}
```

`handle_path` blocks are mutually exclusive and matched in order, so the telemetry
prefix is taken first and the prefix itself is removed before the proxy. Caddy adds the
the TLS certificate and forwards `X-Forwarded-*`; this service never reads them. If the
Relay Server runs behind another proxy, add the same `handle_path` block there.

## Backup and restore

The whole state is the SQLite file in `TELEMETRY_DATA_DIR`. It is cheap to copy safely
with SQLite's own tool, which handles the WAL:

```sh
sudo -u anbot sqlite3 /var/lib/anbot-telemetry/telemetry.sqlite \
  ".backup '/var/backups/anbot-telemetry-$(date +%F).sqlite'"
```

Restore by stopping the service, replacing `telemetry.sqlite` (delete stale `-wal`/`-shm`
files), and starting it again. A daily copy of that one file is enough; losing a day only
loses that day's counts.

Check the totals by hand:

```sh
curl -s -H "Authorization: Bearer $ADMIN_TOKEN" https://relay.an520.fun/anbot-tel/v1/summary | jq .
```

## What a ping holds

```json
{"id":"<uuid v4>","app":"0.0.4","dsBot":"0.0.4","dsh":"0.0.4","os":"darwin","arch":"arm64",
 "locale":"zh","day":"2026-11-29","counts":{"SESSION_QUERY_CORRUPT_SESSION":3},
 "usage":{"bots":"1-5","groups":"0","turns":"6-20"},"update":"idle"}
```

`counts` holds only codes from `shared/payload.ts`; `usage` only the buckets `0`, `1-5`,
`6-20`, `20+`. Both lists are mirrored in `ds-bot/src/features/telemetry/host/telemetry.js` and checked by
`telemetry/test/server.test.ts` and `ds-bot/test/telemetry.test.js`.

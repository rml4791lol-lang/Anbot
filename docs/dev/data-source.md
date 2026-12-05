# Unified data source (host)

#82's first step: one local library for memory, glossary, knowledge and documents
behind an interface, with a merge for copies from more than one device. The workbench
page is a separate package and reads the interface below.

## Where the data is

`<Anbot data directory>/knowledge/`; in the plugin the data directory is `rt.home`
(`<DSH_HOME>/bot`). It holds `records/<id>.md` (one record per file),
`tombstones/<id>` (`{"id", "deletedAt"}`) and `conflicts/<id>.md`. A record file is a
`---` header and a Markdown body. The header has the stable `id`, `kind`, `scope`,
`createdAt`, `updatedAt`, and `fields`, a JSON map from each field (`title`, `body`,
`kind`, `scope`) to `{ at, history }`. `at` is the timestamp of the field's value;
`history` lists the timestamps it descends from; the list is capped, so very old
ancestry becomes a conflict rather than a silent overwrite. The index is only the
directory scan: installing scans `records/` and a missing index is rebuilt on the next
listing. There is no index file.

## The interface

All calls are `POST /api/bot` with `{ endpoint, payload }`; the host module is
`ds-bot/src/host/knowledge/index.js`.

| endpoint | payload | answer |
|---|---|---|
| `knowledge-list` | `{ scope, kind? }` | `{ records }`, metadata only (no body) |
| `knowledge-read` | `{ id }` | `{ record }` with the body |
| `knowledge-write` | `{ id?, scope?, kind?, title?, body? }` | `{ record }` |
| `knowledge-remove` | `{ id }` | `{ removed }` |
| `knowledge-merge` | `{ otherShelfPath }` | `{ added, updated, removed, conflicts, records, tombstones }` |

`scope` is `anbot` or `project:<absolute folder path>`. A new record needs `scope`,
`kind` and `title`; an update needs `id` and may send any of the four fields. Four
kinds: `memory`, `glossary`, `knowledge`, `document`.

Reads are in `READS` (`ds-bot/src/host/channel.js`), so a host that only reads the
team answers them. The three writes refuse a reading host (`bot/read-only`) and a
remote caller (`bot/refused`). `knowledge-merge` resolves the path and refuses
anything outside `rt.home`. The project trust check is a hook: set
`rt.knowledgeProjectTrust = async path => boolean` to refuse an untrusted folder;
until package 0 lands the hook is absent and every absolute folder path is accepted.

## Merge rules

`merge(shelfA, shelfB)` in `ds-bot/src/host/knowledge/merge.js` is pure: it
takes `{ records, tombstones }` snapshots and returns the combined one plus
`conflicts`. Records are kept once by id. A field keeps the copy that descends from
the other's current value (its `at` is in the other's `history`); when both copies
changed the field, the newer value stands provisionally, both complete records go to
the conflict file, and the next merge still reports the conflict. A tombstone on
either side wins, so a removed record never comes back. No CRDT.

## How to verify

```sh
cd ds-bot
DSH_HARNESS="$PWD/dev/harness" node --import ./test/harness-resolve.mjs \
  --import ./test/drain.mjs --test --test-timeout=120000 test/knowledge.test.js
```

The file covers the four kinds, listing by scope and kind, the index rebuilt from the
directory, a same-field merge with a conflict file, different fields both surviving,
a delete not resurrected, the path guard, a reading host and the trust hook. For a
host change also run the smoke test and the full gate from the worktree root:
`DSH_HARNESS="$PWD/ds-bot/dev/harness" sh scripts/gate.sh`.

## Pitfalls

- The `fields:` header value is JSON: a parser that only unquotes `"…"` values reads
  it as empty and gives every field `updatedAt`, so every merge seems a conflict.
- File names come from ids: only write an id that passes `isRecordId`; `read`,
  `remove` and the conflict writer all use it in a path.
- `knowledge-merge` compares both the data directory and the other shelf after
  `realpath`, so a symlink that points outside is refused.
- Writes and scans share one per-shelf queue; never call a public shelf method from
  inside another method's queue callback, or the queue deadlocks.
- The design note `2026-12-05-unified-data-source` was not on `main` when this package
  started; this follows the map layer and ADR-036; check its extra rules when it lands.

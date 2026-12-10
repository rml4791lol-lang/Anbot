# Unified data source and the knowledge base

One local library for memory, knowledge, documents and terms, behind five calls, plus the
knowledge base that fills it with Anbot's own manuals and technical notes (#82, #160).
Design: `docs/plans/2026-12-05-unified-data-source.md` §1–§5; record format and
`GLOSSARY.md`.

## What exists

- `ds-bot/src/host/data-source.js`: `rt.dataSource` with `get`, `put`, `list`, `search`
  and `merge`, plus `device` and `reindex`. A caller names the scope; nothing is guessed.
- `ds-bot/src/host/data-source/library.js`: the files under `<data directory>/library/`.
  One record is one `.md` file with a frontmatter header (`record.js`), a stable UUIDv7
  id, `type` (`knowledge`, `doc`, `term`), `scope`, per-field `updated: { at, device }`,
  `sources`, `device` and `deleted`. Scope folders are `scopes/anbot/`, `scopes/shared/`
  and `scopes/projects/<id or p-hash>/`, each with `knowledge/`, `docs/` and `glossary/`.
  `INDEX.md` at the root and in each scope is generated for a person; never edit it.
- Scopes read from the most specific to the widest: `project:<id>` → `shared` → `anbot`;
  the same id is shown once, from the narrowest scope that has it.
- `ds-bot/src/host/data-source/merge.js`: the four rules. Same id and same content is a
  no-op; fields take the newer change; a field changed on both sides at the same moment
  keeps one copy and leaves the other in `library/conflicts/<id>-<device>-<at>.md`; a
  delete is a tombstone (`deleted: true`, `deletedAt`, `deletedBy`) and wins over older
  content unless a later restore says otherwise. A change made beside a delete goes into
  the conflict file instead of being dropped.
- A change runs one at a time through the library's serial line, reads the record after
  its turn, and writes whole files to a temporary name before renaming them into place;
  two merges or a merge beside a put never overwrite each other. `test/data-source.test.js`
  holds two merges at once and a storm of puts and merges.
- `ds-bot/src/host/data-source/index.js` and `search.js`: a SQLite FTS5 index with the
  trigram tokenizer under `library/.index/`, rebuilt when missing; when SQLite or FTS5 is
  unavailable the search reads every record and ranks with BM25. The index is never the
  truth: delete `.index/` and the next search rebuilds it (a test compares the answers).
- `ds-bot/src/host/data-source-memory.js`: the memory scopes (`team`, `bot:<id>`,
  `group:<id>`) behind the same five calls. It goes through `memory.js`'s own
  `addEntry` / `replaceEntry` / `removeEntry` and its change log; it writes no memory file
  itself (ADR-006).
- `ds-bot/src/features/workbench/host/knowledge.js`: registers the bundled notes in the `anbot` scope at the
  first read of a writable host. The notes are every `src/host/skills/*/SKILL.md` and its
  references, plus the copies of `docs/dev/` in `ds-bot/knowledge/`. A changed note is
  rewritten, a dropped one is retired (`retired: true`); a note a person deleted stays
  deleted. Nothing from the person's own DSH is imported.
- `ds-bot/scripts/build-knowledge.mjs`: copies the `docs/dev` notes the package ships
  (named in `NOTES`) into `ds-bot/knowledge/`; `npm run build` runs it and
  `node scripts/build-knowledge.mjs --check` fails when a copy is stale.
- `ds-bot/src/features/workbench/client/knowledge.js`: the knowledge page, the prototype's `NotesTool`
  (`docs/design/desktop-prototype/src/tools.js`): a rail of kinds, the search field, one
  row per note with a dot, title and date, and the note's Markdown under its row while it
  is open. Read-only, `anbot` scope only. `workbench.js` registers `module:notes` and
  `MODULE_PAGE_IDS`; the notes card shows `1 note` / `{n} notes`.
- `read_knowledge` (through the DSH tool registry): no arguments lists, `query` searches,
  `id` reads one whole and `from` continues a long note. `knowledge-list`,
  `knowledge-search` and `knowledge-read` are the page's three reads on the Bot channel;
  a host that only reads answers all three.

## Run and verify

```sh
cd ds-bot
npm run build                            # client.js and knowledge/ copies
node scripts/build-client.mjs --check
node scripts/build-knowledge.mjs --check
node --import ./test/harness-resolve.mjs --import ./test/drain.mjs \
  --test test/data-source.test.js test/data-source-record.test.js \
  test/data-source-merge.test.js test/data-source-search.test.js \
  test/data-source-memory.test.js test/knowledge.test.js \
  test/knowledge-bundle.test.js test/knowledge-page.test.js test/workbench.test.js
npm run lint
```

For a page check, start a freshly reset bench with the mock model (a free web port), log
in from `web.log`, open Workbench, turn the knowledge base on, open its page, search a
word and expand a note. Screenshots belong in `docs/design/screenshots/knowledge/`.
Host changes also need the smoke bench; stop every bench afterwards.

## Pitfalls

- `ds-bot/knowledge/` is committed. Edit a `docs/dev` note and the bundle test fails
  until `npm run build` copies it again.
- A knowledge record's file name keeps the title it was first written with; changing a
  title does not rename the file.
- A delete keeps the body in the file as a way back. `list(scope)` hides it;
  `list(scope, { deleted: true })` lists the tombstones, which is what the sync needs.
- `library/` is the truth, not the catalog in memory and not `.index/`. A file that is not
  in its scope's folder is skipped and logged, never moved by a read.
- The memory adapter keeps its delete markers in `library/memory-deleted.json`; memory.js
  itself still keeps no tombstones. Do not add memory writes anywhere else.
- The page must not grow an editor in this version: the ticket leaves writes out of the
  interface.

# Dex and growth (host half)
The host half of [#93](https://github.com/rml4791lol-lang/Anbot/issues/93): growth evidence, grades
and the dex read model with its four endpoints. The client half builds against the shapes below.
Design: `docs/plans/2026-12-03-evolution-and-grades.md` §2, §3, §6, §8; contract:
`docs/design/data-contract.md`, Evidence, Grade and Dex.

## How to run
```sh
cd ds-bot
npm test                                                # whole unit suite
DSH_HARNESS="$PWD/dev/harness" node --import ./test/harness-resolve.mjs \
  --import ./test/drain.mjs --test --test-timeout=120000 \
  test/growth-grade.test.js test/growth-evidence.test.js test/growth-dex.test.js
```

A change to `index.js` or `src/host/` also runs the smoke bench from AGENTS.md.

## How it is built
- `src/host/growth-grade.js` — pure functions and constants, no storage. `replayGrade` replays
  a Bot's evidence once per unit, then once at now for the window that left, and returns
  `{letter, start, cappedBy, dims, next, changes, samples}`. The 12 scenarios of
  `dev/grade-sim.py` and three extra ones are tests with the design note's table values.
- `src/host/growth-evidence.js` — `ledger/evidence-<day>.jsonl`, one JSON record per line,
  appended synchronously in the team's time zone like `tasks-<day>.jsonl`. The id is
  `source:unit` (`handoff:<work>`, `goal:<goal>:<stage>:<task>`, `run:<run>`); a set built from
  every evidence file on first write stops a second write of the same id, including after a
  restart. `growthEvidence.rowsForBot` reads and caches files by size and mtime.
- `src/host/growth-dex.js` — the read model. Every call derives the card, detail and drill-down
  from `state.bots` and the evidence ledger; nothing is stored. `dexNo` is written at creation
  (`roster.js`) and migrated in `store.js` in createdAt order; a deleted number is never reused.
  `remark` is the only user-written field.
- Hooks: `handoffs.closeWork` calls `rt.noteGrowthHandoff`, the `group_goal` tool and
  `goalControl` stop call `rt.noteGrowthGoal`, and `workflow-runs.settle` calls
  `rt.noteGrowthRun`. A unit is written only when it has a verdict: typed hand-off checks, a
  passed goal stage (typed or manual upstream acceptance), or a run end. A hand-off with no
  check and no upstream verdict writes nothing.
- Model changes: `updateBot` writes `bot.modelChangedAt` when the model value changes. The dex
  counts only evidence whose `model` equals the Bot's current model and whose `at` is at or
  after that moment; older records stay in the ledger and in `dex-evidence`, not in `dims` or
  `grade`.
- Start grade: `local-agents/engines.js` declares `startGrade: 'B'` on Claude Code and Codex;
  `engineStartGrade` reads it, anything else starts at F. No built-in Bot gets a start here.

## Endpoints
All go through `POST /api/bot`, answered by `channel.js`; the three reads are in `READS`.

| endpoint | payload | value |
|---|---|---|
| `dex-list` | `{grade?, evolvable?, search?}` | `DexEntry[]`, ascending `no` |
| `dex-detail` | `{id}` | `BotDetail` |
| `dex-evidence` | `{id, page?, pageSize?}` | `Evidence[]`, newest first, page 0-based, 20 per page (max 100) |
| `dex-remark` | `{id, text}` | `null`; empty text clears |

Unsourced fields are `title: ''`, `origin: null`, `figure: null`, `form: null`, `shiny: false`,
`offers: []`, `lineage: []`, `quotes: []`, `entry: ''`, no `quote`. `dex-evidence` returns the
contract's fields only; the host's `model` is stripped.

## How it is verified
- `test/growth-grade.test.js` — 25 tests; every row of the design note's simulation table and the
  extra `grade-sim.py` scenarios, exact transition lists, `cappedBy`, `next`.
- `test/growth-evidence.test.js` — 15 tests; the three sources, no-verdict not written, fit item
  refs, idempotence in one process and after a restart, read-only, torn lines, and the
  hand-off/goal/run hooks end to end.
- `test/growth-dex.test.js` — 9 tests; card fields and unsourced nulls, detail, page order, model
  reset, remark save/clear, not-found, a read-only window, working status, dexNo on create/delete.
  Focused regression (`roster`, `store`, `legacy-state`, `group-goal`, `handoff-*`, `workflow-runs`,
  `install`): 285 tests, all pass.

## Pitfalls
- Evidence `at` is an ISO string in the contract but every window and grade calculation is in
  milliseconds. The normalizer accepts both, so a record can be re-normalized on read.
- The goal hooks sit in the tool and user-control paths, not inside the exported
  `passGoal`/`stopGoal`/`completeGoal` functions: those are pure and have no `rt`. A new caller
  of one of them must call `noteGrowthGoal` too.
- The ledger's dedupe set is built lazily from all evidence files. Do not append a record by
  hand or the set cannot see it until the next process.
- A read-only window migrates dexNo/remark in memory but cannot save it; the next writing host
  persists the numbers. Do not assign numbers in the read model.
- The dex number is taken before the Bot record is saved; a failed creation leaves a gap, which
  is intended: numbers are not reused.

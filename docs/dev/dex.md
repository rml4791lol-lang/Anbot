# Dex and growth (host and client)

The dex is a DSH main panel (`main` slot, key `dex`) over the host's growth read model: every
Bot as a card wall or roster, the chosen Bot in a detail column, evidence drill-down, and the
one writable field, the remark. The detail is the whole record (#157): identity, grade and
evidence, tags, loadout, form, lineage, quotes, entry and evolution offers. The design is
`docs/plans/2026-12-03-evolution-and-grades.md` §2, §3, §6, §8; the shapes are
`docs/design/data-contract.md`, Evidence, Grade and Dex.

## Run it
```sh
cd ds-bot
npm run build && node scripts/build-client.mjs --check
npm test                       # whole unit suite, growth and dex tests included
DSH_HARNESS="$PWD/dev/harness" node --import ./test/harness-resolve.mjs \
  --import ./test/drain.mjs --test --test-timeout=120000 \
  test/growth-grade.test.js test/growth-evidence.test.js test/growth-dex.test.js \
  test/dex-model.test.js test/dex-view.test.js
npm run lint
cd .. && DSH_HARNESS="$PWD/ds-bot/dev/harness" sh scripts/gate.sh
```
A change to `index.js` or `src/host/` also runs the smoke bench from AGENTS.md.

## Host half
- `src/host/growth-grade.js` — pure functions and constants, no storage. `replayGrade` replays
  a Bot's evidence once per unit, then once at now for the window that left, and returns
  `{letter, start, cappedBy, dims, next, changes, samples, days}`. An upgrade needs the grade's
  `MIN_SAMPLES` and its `MIN_DAYS` different UTC days (`days`); a downgrade reads the upper bound
  alone, so bunched evidence never takes a grade down. `needsFor(letter, dims, days)` names the
  sample, bound and day a grade still misses; without `days` it reports the old shape. The
  scenarios of `dev/grade-sim.py` (including the day-bar and pace sections) are tests; the table
  rows use its values.
- `src/host/growth-evidence.js` — `ledger/evidence-<day>.jsonl`, one JSON record per line,
  appended synchronously in the team's time zone like `tasks-<day>.jsonl`. The id is
  `source:unit` (`handoff:<work>`, `goal:<goal>:<stage>:<task>`, `run:<run>`); a set built from
  every evidence file on first write stops a second write of the same id, including after a
  restart. `growthEvidence.rowsForBot` reads and caches files by size and mtime.
- `src/host/dex-detail.js` — what the record already answers, derived on every read and
  never stored: `originOf` (a local-agent route is `native`, everything else `custom`;
  nothing records a built-in or market Bot), `formOf`/`lineageOf` (a Bot with no evolution
  is in its base form, named after itself), `tagsOf` (fixed category, earned tags, remark),
  `earnedTagsOf` (a run of `FIRST_PASS_MIN` units at the end of the counted evidence that
  passed first time; a row with no first-pass item is not a break), `quoteOf` (the first
  sentence of the newest assistant line in the Bot's own chat, from `rt.chatTail`; a later
  user line does not hide it, a Chinese full stop ends it without a space, and a fenced or
  indented code block at the first line is no quote) and `entryOf` (an English source template built from
  role, grade and evidence count, which the view fills and translates). The forms ledger
  (design §4, §8) has no writer, so nothing extends the lineage yet.
- `src/host/growth-dex.js` — the read model. Every call derives the card, detail and drill-down
  from `state.bots` and the evidence ledger; nothing is stored. `dexNo` is written at creation
  (`roster.js`) and migrated in `store.js` in createdAt order; a deleted number is never reused.
  `remark` is the only user-written field. `gradeOf` replays the model's whole history up to now
  and lets `growth-grade.js` expire the 180-day window; feeding only window rows would restart the
  replay at F. `gradesFor` reads the ledger once per view and groups by Bot, and `live()` carries
  its letters, so an unchanged poll refreshes the column's ring when a day leaves the window.
- Hooks: `handoffs.closeWork` calls `rt.noteGrowthHandoff`, the `group_goal` tool and
  `goalControl` stop call `rt.noteGrowthGoal`, and `workflow-runs.settle` calls
  `rt.noteGrowthRun`. A unit is written only when it has a verdict: typed hand-off checks, a
  passed goal stage (typed or manual upstream acceptance), or a run end. A hand-off with no
  check and no upstream verdict writes nothing.
- Model changes: `updateBot` writes `bot.modelChangedAt` when the model value changes and
  records the first use of the new model in `bot.modelSince` (`{ [modelRef]: ms }`). The dex
  counts only evidence whose `model` equals the Bot's current model and whose `at` is at or
  after that model's first use: a model the Bot already earned evidence on keeps it when it is
  chosen again, and a model no unit has run on starts at zero. A team saved before
  `modelSince` existed counts the whole history of the model it runs on, so a Bot emptied by
  an earlier switch comes back whole. Evidence of another model stays in the ledger and in
  `dex-evidence`, out of `dims` and `grade`. `update-bot` answers with `regrade`
  (`{ model, before, after, since }`) when the call names a model, so the panel can say the
  grade was judged again.
- Start grade: `local-agents/engines.js` declares `startGrade: 'B'` on Claude Code and Codex;
  `engineStartGrade` reads it, anything else starts at F. No built-in Bot gets a start here.

## Client half
- `src/client/dex-model.js` normalizes each answer: two `dims` always exist, an absent grade is
  `F`, an absent window is 180 days, unknown tags/needs/evidence keys are dropped. `filterRows`,
  `gradeCounts`, `sortRoster` and `evidenceRowsOf` are pure; no grade math lives here.
- `src/client/dex-view.js` loads the list on mount and on every filter change; counts stay from
  the unfiltered answer. The chosen Bot's detail is cached per id and refreshed when selected.
  A filter that hides the chosen Bot falls back to the first visible one until it returns.
  The host filters `grade`, `evolvable` and `search`; the page narrows grade, shiny and
  evolvable again locally, so the wall stays honest if one of them moves server-side.
- Down-drill: a dimension button opens `dex-evidence` page 0 with the host's page size; `Show more
  evidence` asks the next page and appends, and a page shorter than 20 ends the paging. Each
  record opens to its facts (source, outcome, completion, fit items, counts, difficulty, blind,
  prediction, reference). A dimension with no applicable samples says `Nothing applied`.
- Remark: posts `dex-remark` on blur or Enter, shows the new text at once, and rolls back with
  a note when the call fails (including `bot/read-only`).
- Sourced blocks: the identity carries the role, tier, origin and status, and its portrait
  is an uploaded photo, else a shape the owner chose, else the persona a native engine
  declares, else the roster's mark (the host leaves the engine's default badge and the
  default mark it covers out of the avatar); tags are split into
  fixed, earned (the host template filled with its count) and remark; loadout; form (the
  current form's face and the `Figure` line says `Not yet`); lineage (the builder and the
  Bots it built come from the roster's `createdBy`, the first form says it has not evolved);
  quotes by occasion; the entry fills the host template with the record's facts. `title`,
  `shiny`, `offers` and the figure manifest have no source, so no title or star is drawn and
  the evolution block says `No evolution offer right now`. A zero-sample F says it has no
  samples and prints the first stretch from `next`.
- Selection: the chosen Bot is shown only by the detail column. The card keeps `aria-pressed`
  for assistive tech but has no selected outline, border or fill; the roster row has no
  selected style. `DEX_CSS` is asserted to carry no `[aria-pressed]`/`[aria-current]` rule for
  those selectors.
- Entry: `src/client/side-entries.js` lists `Dex` between `Automation` and `Plugins`; rail and
  wide forms share the row. `index.js` registers the panel and its sheet. Opening a conversation
  clears the panel first (`leavePanel`), so a Bot click returns to chat.

## Endpoints
All go through `POST /api/bot`, answered by `channel.js`; the three reads are in `READS`.

| endpoint | payload | value |
|---|---|---|
| `dex-list` | `{grade?, evolvable?, search?}` | `DexEntry[]`, ascending `no` |
| `dex-detail` | `{id}` | `BotDetail` |
| `dex-evidence` | `{id, page?, pageSize?}` | `Evidence[]`, newest first, page 0-based, 20 per page (max 100) |
| `dex-remark` | `{id, text}` | `null`; empty text clears; at most 200 characters |

Unsourced fields are `title: ''`, `figure: null`, `shiny: false`, `offers: []`. `quote` is
the newest answer's first sentence or `null`; `lineage` is one base record; `quotes` holds
that answer as one `complete` quote when there is one; `entry` is the host's English source
template. `dex-evidence` returns the contract's fields only; the host's `model` is stripped.
A read-only window serves the three reads and refuses `dex-remark` with `bot/read-only`.

## How it is verified
- `test/growth-grade.test.js` — every row of the design note's simulation table and the
  extra `grade-sim.py` scenarios, exact transition lists, `cappedBy`, `next`, the
  downgrade-only expiry and the dimension with no samples.
- `test/growth-evidence.test.js` — the three sources, no-verdict not written, fit item
  refs, idempotence in one process and after a restart, read-only, torn lines, and the
  hand-off/goal/run hooks end to end.
- `test/growth-dex.test.js` — card fields and unsourced nulls, detail, page order, model
  reset and `modelChangedAt`, remark save/clear and the 200-character limit, not-found,
  a read-only window, working status, dexNo on create/delete, hidden and archived listing,
  category search, run-only and no-check hand-offs, the state grade payload, the unchanged-poll
  grade refresh without a save, the entry template, the newest answer as the quote (also
  when a user line follows it), the Chinese full stop without a space, fenced, tilde
  and indented code first lines giving no quote, and the avatar: a native Bot's engine
  badge left out, an uploaded photo kept.
- `test/dex-detail.test.js` — origin, the earned-tag run and its breaks, the base form and
  lineage, quote extraction (first sentence, clipping, a user line after the answer, the
  Chinese full stop, fenced/tilde/indented code first lines, and a user line with no answer
  giving none), the entry templates, and that every engine persona is an approved live persona.
- `test/dex-model.test.js` — contract shaping, defaults, filters, counts, sorting, evidence facts,
  empty answers, offers and branches, figure, quotes and lineage records.
- `test/dex-view.test.js` — a fixed host through a stubbed `fetch`; cards, filters, search
  payloads, detail, zero-sample F, evidence pages (0-based), remark write and rollback, roster
  sort, the detail blocks and their order (tags, loadout, form, lineage, quotes, entry,
  evolution), the detail portrait drawing the persona when there is no photo or chosen
  shape, a chosen shape keeping the mark, an uploaded photo coming first, and the
  no-selection-frame assertions on `DEX_CSS`.
- `test/sidebar-pyramid.test.js` — the entry sits between Automation and Plugins, opens the `dex`
  panel and is current while it is open.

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
- The quote comes from `rt.chatTail`, which fills on first read and is kept per session/event.
  The first answer after a reload may therefore carry no quote; the next poll or selection
  has it. `chatTail` keeps `kind`, `seq`, the newest assistant line (`answer`) and its raw
  `text` for this; do not trim them to `preview`/`lastAt`.
- The entry is an English source template, translated by the view like an earned tag. A new
  template needs its keys in `i18n.js` and every `locales/` file; the values come from the
  record, not from the host sentence.
- The dex number is taken before the Bot record is saved; a failed creation leaves a gap, which
  is intended: numbers are not reused.
- `client.js` is generated. Edit `src/client/`, run `npm run build`, and commit both; the
  `--check` compares the bundle byte for byte.
- A duplicate i18n key breaks the esbuild build; keys shared with the shell block must not be
  repeated in the dex block.
- React does not see a jsdom input change set through `input.value`; the view test uses the
  prototype's value setter, then dispatches `input`.
- New hardcoded colors fail the style gate; use `--bt-*` tokens, `rgba(0,0,0, …)` only for
  shadows and the scrim.
- A main-area panel does not leave when a conversation opens; `openSession` clears it with
  `selectPanel(null)`.

## Seed and screenshots
The pictures were taken on a throwaway home (`ANBOT_HOME` and `ANBOT_SHELL_DATA` under `/tmp`)
with the mock model and the app started from `app/`, using the synced `app/node_modules/ds-bot`.
The roster was created through the product: first-run made Chief; `工程师`, `画师` and `宇航员`
were created from Chief's own chat. The group `发布组` (Chief admin, `工程师` member) ran one
group Goal, `发布前检查`, to completion: three stages, one task each assigned to `工程师`, each
stage one typed command check (`echo seeded-1/2/3`). `工程师` executed each check, Chief passed
each stage with its evidence and completed the goal. `工程师` ended at grade E: 3 evidence rows,
lower bound 0.526 on both dimensions. Later `宇航员` ran the mock `smoke-survey` workflow from its
own chat and approved the one workflow tool request; that run is evidence with no fit item, so its
fit dimension has no samples and the page says `没有适用的样本`. The walk then changed the remark
to `发布检查跑得稳` and clicked Chief in the column to return to the conversation. The column's
rings come from the same host grade: `工程师` shows E; Chief has no evidence, so it shows none.
The pictures of the page: the cards, the Engineer detail and the E ring in the column, in dark
and in light; the English labels; the evidence list with one record expanded; the roster layout;
and 宇航员 with completion samples and `没有适用的样本` on fit.

The #157 detail pictures were taken on the mock bench (`dev/bench.sh g5 3301 9301`) with the same
roster: 1320×860 light and dark, the detail scrolled to the record (the quotes and the entry),
and 508×860 for the desktop's minimum width. The quote is 工程师's newest own-chat answer; the
entry is built from its role, grade and three evidence rows. 画师 is the detail with zero samples,
Chief's family line is the flagship one, and 宇航员's fit bound caps the grade at E. Measured on
the bench: at 1320 the detail column is 320px and the page has no horizontal overflow; at 508 the head wraps to two rows and `.bt-dex`, the body and the document all have the
same scroll width as their width.

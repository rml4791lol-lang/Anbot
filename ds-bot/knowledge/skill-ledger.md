# Skill ledger (#84)

What each Bot was offered, loaded and judged for, turn by turn, and the page that
reads it. Two records feed it:

- `state.skillLedger` keeps one row per work ticket, as #136 landed it: the
  shortlist snapshot at dispatch (`given`), what the doing Session loaded with the
  `skill` tool (`loaded`), what the delegator expected (`expectSkills`), which names
  were missed (`missed`), and what the ticket became (`outcome`). It is kept for the
  older read and for the turn writer's expectation lookup; it is not the source of
  the page.
- `<Anbot 数据目录>/ledger/skills-<YYYY-MM-DD>.jsonl` is the fact source: one line
  for every turn a Bot finishes, the three-state record of design §5. A verdict that
  arrives after the turn (acceptance, a rework) is a new line for the same turn;
  reading folds them, an append writes only at the end, and a file is rewritten only
  to drop its oldest lines past the retention bound. A replayed turn or verdict adds
  no line, also after a restart.

The page is one Bot's ledger in the main area, opened from the Skills card of its
settings. It has two views, all turns and the missed ones, each skill's proficiency,
and one turn's detail.

## Run and verify

```sh
cd ds-bot
DSH_HARNESS="$PWD/dev/harness" node --import ./test/harness-resolve.mjs \
  --import ./test/drain.mjs --test --test-timeout=120000 \
  test/skill-ledger.test.js test/skill-ledger-turns.test.js test/skill-ledger-page.test.js
```

- `skill-ledger.test.js` — the ticket rows in `state.json` and the `skill-ledger
  { botId }` read (#136).
- `skill-ledger-turns.test.js` — the turn file: a line per finished turn, the three
  outcomes, append-only replay, proficiency, missed triggers, and the page read.
- `skill-ledger-page.test.js` — the React page, the panel registration, the settings
  row, and the client shell wiring.

The smoke scenario is in `dev/smoke.mjs`: `a work declaring expected skills records
the miss` checks the ticket row, `the ledger file holds the missed turn and a turn
that loaded the skill and passed` checks `skill-ledger-view`. It needs the normal
bench:

```sh
export DSH_HARNESS="$PWD/dev/harness" CONTEXT_WINDOW=100000 CHECK_RATIO=0.45
dev/bench.sh smoke 3176 8876 reset
node dev/smoke.mjs smoke 3176
dev/bench.sh smoke 3176 8876 stop
```

The mock command in a Bot message is `加载技能 a,b [跑 命令]`; it loads each skill
with the `skill` tool, runs the shell command, then answers. That turn supplies the
executed evidence the typed acceptance check needs, so the host judges it a pass.

## How it is built

- `src/host/skill-ledger.js` owns the pure reads (`cleanTurn`, `missedSkills`,
  `missesOf`, `notOfferedOf`, `proficiencyOf`, `skillStats`), the file cache, the
  append-only writer, and the `skill-ledger-view` read model.
- The writer listens on `ctx.on('session/event')`: `turn/start` opens a live entry,
  `tool/call` + `tool/result` credit a successful `skill` load, `turn/end` with
  `reason.kind === 'completed'` writes the line. `index.js` puts `skillLedger` before
  `turns` in `MODULES`, so the line is in the file before `turns` hands the answer
  back and `handoffs.js` judges the work in the same event.
- A ticket is a work with a `to` (a Bot delegation), or a task work with `toTaskId`
  (a Goal task that carries a work, `task:<id>`). Group waits and subagent runs are
  not tickets: neither hands work to one Bot.
- `ticketOf` reads the work a turn answers through `rt.workOf`, else the work of the
  background task its Session runs through `rt.taskBySession`, and only accepts it
  when the ticket names this Bot.
- `needed` is `yes` when the ticket named expected skills, with `basis: 'rule'`; a
  turn without expectations is `unknown` with no basis. `no` and the judge/user
  bases have no writer yet.
- `offered` is the names the Session's catalog gives read through
  `rt.sessionSkillCatalog` in `capabilities.js`. A Bot with a shortlist gets the
  intersection of that catalog and its shortlist: a shortlisted name the profile
  lacks or could not mount is not offered, and a name outside the shortlist is not
  either. A read that did not complete leaves `offered: null` for both kinds of Bot,
  and no absence is claimed from it.
- `outcome` starts `unjudged`. `handoffs.js` passes the verification on `closeWork`
  to `skillLedgerOutcome`: `verified` appends `pass`, `needs-review` `fail`. A rework
  (`rejectWorkAcceptance`) appends `fail` to the attempt's turns. `dropWork` and an
  abandoned close leave the turns as they were.
- Proficiency is the one-sided 95% Wilson lower bound over judged turns that needed
  the skill and loaded it; under `SKILL_PROFICIENCY_MIN` (5) the number is `null`
  and the page says why. A miss never lowers it.
- The file is read again only when a day file's size or mtime changed. A last line
  without its newline was torn by an interruption and is not a turn; the next append
  starts on a fresh line.
- The turn file has a retention bound, so a long-lived team does not fold all of its
  history on every write and read: one day file keeps at most
  `SKILL_LEDGER_FILE_LINES` (1000) lines, and the oldest lines are dropped when an
  append takes it over; the writer deletes day files older than
  `SKILL_LEDGER_DAYS` (30) days. A read folds at most that window, and a read-only
  host deletes nothing.
- The page's key is `skill-ledger:<botId>`, registered for every Bot including Main
  Bots, and its CSS is `SKILL_LEDGER_CSS` in the shell sheets. The way in is the last
  row of the Skills card; opening it closes the settings dialog first. A Bot that
  leaves the roster takes its page with it.

## Page states

`test/skill-ledger-page.test.js` covers the two views, the missed kinds (never
offered, offered but not loaded, not known when the catalog was not read), the
proficiency states (number, not enough samples, not judged yet), the detail, the
empty states, the Bot picker, and the reads being cancelled when the page closes.

The bench checks every state in light and dark at 1320×860 and at the narrowest
width; screenshots are in `docs/design/screenshots/skill-ledger/`. Read the page's
own geometry (`.bt-sl`, `.bt-sl-head`, `.bt-sl-body`, `.bt-sl-row`) rather than
guessing from the screenshot.

## Pitfalls

- The tool parameter is snake_case (`expect_skills`) like every other team tool;
  the ledger row is camelCase (`expectSkills`) like the rest of the read models.
- `noteEvidence` pairs a tool result with its call through `callsBySession`. A result
  without that call cannot credit a load; restart reconciliation covers the full
  event list.
- A task Session's turn info has no `work`; the ledger resolves its ticket through
  `taskBySession(sessionId).task.workId`. Do not rely on `workOf(info)` there.
- Adding the `expect_skills` parameter lengthens the `delegate_work` schema, so the
  in-place condense size in `dev/smoke.mjs` changes. Re-run `Writer keeps working`
  and read the mock log's token counts before choosing the `长文 N` size; the
  comment above the loop records the measured numbers.
- The longer prompt can also push another part over the check line. The peer
  messaging step reads the foreground when the peer task settles: a part switch at
  the end of its own slow turn is not the peer message's doing.
- The gate's `borrow_harness` replaces `ds-bot/dev/harness/node_modules` with a link
  to the main checkout's install and its cleanup removes it. Restore the shared
  link after a gate run if direct test commands are to keep working.
- Never point a test at a real DSH home. The tests use a temporary home through
  `removeHome` from `test/tmp-home.mjs`.
- In a JSDOM test, do not compare a DOM node with `null` through `assert.equal`: on
  failure Node inspects the whole element, which is huge and circular, and the test
  hangs instead of failing. Compare a count or an attribute. One such assertion
  hung the page test for over an hour on 2026-12-06.
- The page renders every turn's detail closed and inert, so selectors such as
  `.bt-sl-detail dt` match every row. Scope them to `.bt-sl-item[data-open]`.

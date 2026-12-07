# Skill ledger (#84)

The host side of the three-state skill record: for each work ticket given to a Bot,
what its skill shortlist offered at dispatch (`given`), what the doing Session actually
loaded with the `skill` tool (`loaded`), what the delegator expected (`expectSkills`),
which expected names were missed (`missed`), and what the ticket became (`outcome`).

## Run and verify

```sh
cd ds-bot
DSH_HARNESS="$PWD/dev/harness" node --import ./test/harness-resolve.mjs \
  --import ./test/drain.mjs --test --test-timeout=120000 test/skill-ledger.test.js
```

The smoke scenario is `a work declaring expected skills records the miss` in
`dev/smoke.mjs`. It needs the normal bench:

```sh
CONTEXT_WINDOW=100000 CHECK_RATIO=0.45 dev/bench.sh smoke 3176 8876 reset
node dev/smoke.mjs smoke 3176
dev/bench.sh smoke 3176 8876 stop
```

The mock command is `派技能 <Bot>: <goal> | <skill>`; it emits `delegate_work`
with `expect_skills`. The receiving Bot answers in prose and never loads the skill,
so the ledger row must carry the miss.

## How it is built

- `src/host/skill-ledger.js` owns the rows and the pure `missedSkills(row)`;
  `loadedSkillsFromEvents` reads Session events exactly like task evidence.
- `handoffs.js` calls `rt.skillLedgerOpen` from `openWork`, notes loads in
  `noteEvidence` and on restart reconciliation, and stores the final outcome in
  `closeWork` (answered/abandoned) and `dropWork` (dropped).
- A ticket is a work with a `to` (a Bot delegation), or a task work with `toTaskId`
  (a Goal task that carries a work, `task:<id>`). Group waits and subagent runs are
  not tickets: neither hands work to one Bot.
- `given` is the receiver's `skillShortlist` names at open time. A Bot without a
  shortlist records `[]`; the full profile catalog is not guessed.
- `loaded` counts only a `skill` call whose result came back without an error. The
  call arguments carry the name; the result body repeats it.
- `delegate_work` takes the optional `expect_skills` array (schema name; host and
  rows use `expectSkills`). It is passed through every dispatch path, including the
  busy-foreground background task (`spawnBotHandoffTask`).
- `skill-ledger { botId }` is read-only (`READS`) and returns at most 200 rows
  newest first. Stored rows are capped at 200 per Bot.
- A live work reports its `state` (`open`, `paused`, `need_input`); a closed one
  reports `answered`, `abandoned` or `dropped`. The read view resolves this.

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
- Never point a test at a real DSH home. This test uses a temporary home through
  `removeHome` from `test/tmp-home.mjs`.

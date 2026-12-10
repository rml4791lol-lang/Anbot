# Workflow journal and resume

The engine's execution journal (#68) and the resume built on it. A run that an app close, a
model error or a stop cut off leaves a chained journal; a later start that continues it takes
the completed prefix from the journal instead of starting those subagents again.

## Run and check

```sh
cd ds-bot
npm run build
node --import ./test/harness-resolve.mjs --import ./test/drain.mjs --test \
  test/workflow-engine-journal.test.js test/workflow-journal.test.js test/workflow-run-client.test.js
npm test
node scripts/build-client.mjs --check
npm run lint
```

`test/workflow-engine-journal.test.js` covers the engine half (append-only records, the hash
chain, the size limit, reuse of a completed prefix, and the three interruptions). The host
half is `test/workflow-journal.test.js`: the service the engine gets, the resume gate, the
index fields and the channel endpoint.

## How it is built

- The engine writes `<Anbot 数据目录>/workflow-journal/<run id>.jsonl`, one JSON line per
  host-side action, through `RunJournal` (`ds-bot/src/workflow-engine/journal.js`). Each
  record is `{seq, at, type, data, prev, hash}`; `hash = sha256` over the record without its
  hash, `prev` is the previous record's hash, `seq` starts at 1 and never skips. The file is
  only appended to.
- `readJournal` verifies the whole chain before anyone reuses a record: a changed, deleted
  or moved record makes the journal `corrupt`, and nothing from it is reused. A torn last
  line (a process that died mid-write) is left out and the rest still reads.
- The run stops recording at `JOURNAL_LIMIT` (20 MB) by writing one `overflow` record; the
  run goes on, and `resumable` says `limit`. A write that fails stops recording the same way
  and never fails the run.
- `ds-bot/src/features/workflow/host/workflow-journal.js` hands the engine the directory through the
  `dsBotWorkflowJournal` service (`{ dir, takeResume(sessionId) }`), keeps one resume
  registration per Session, and answers `resumable` and the resume. `workflowRunStartFrom`
  starts the same script through the ordinary `workflow` path, so the run is still DSH's
  job and its log is still `tool-workflow/*`.
- The registration is taken once, by the next start in that Session, and no other start may
  take it meanwhile. A registration no call comes for is dropped after 60 s
  (`RESUME_REGISTER_MS`).
- The index row keeps `resumedFrom`, `resumedStep`, `resumedBy`, `resumedTo` and
  `reusedSeqs`; the views carry them, the members a resume took from the journal are marked
  `reused` and do not count tokens. `JOURNAL_KEPT_DAYS` (14) removes journals of runs the
  index no longer keeps.
- `workflow_resume` is a team tool that exists only while the engine reports `journal` and
  `resume`. A model call asks the user first and only resumes a run of the calling Bot's
  own. The user resumes from the run card / run detail without a confirmation.
- The script must be byte for byte the one the journal was written for; a mismatch fails the
  call before any subagent starts and never turns into a fresh run.
- A resume reuses the completed prefix only: reuse ends at the first call the journal does
  not show as completed. A parallel or pipeline branch that finished after that call runs
  again, which is why the tool says "the completed prefix is not run again".

## How to see it

Run a multi-step script on the bench, stop the bench while a subagent is going, start it
again and resume the run from its card. The card says `Resumed from step N`, the members
that completed show `Reused`, and the run finishes with the same result as an uninterrupted
run. The stopped run keeps its row and says it was continued to the new run.

## Pitfalls

- A resume registration belongs to the Session, not the run: the next start in that chat
  carries it. A start that does not go out releases it (`workflowJournalRelease`).
- `script` on the run view is shortened for display; a resume reads the whole script from
  `workflowRunRecord`.
- Enabling `journal` without `resume` (or the reverse) counts as engine off for the host:
  both are needed to record and to continue.
- The engine's journal is a cache, not the source of truth: the run's lifecycle stays in
  DSH's `tool-workflow/*` events, and the resume annotation is in Anbot's index.

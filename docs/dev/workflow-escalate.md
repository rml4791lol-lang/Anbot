# Workflow questions and holes

A subagent asks the Bot that runs its workflow (`escalate`), and a script stops at a hole the
Bot fills while the run goes (`hole`). Both are engine capabilities (#69); the host puts the
wait in the Bot's chat and gives the Bot the two tools that end it.

## Run and check

```sh
cd ds-bot
npm run build
node --import ./test/harness-resolve.mjs --import ./test/drain.mjs --test \
  test/workflow-engine-escalate-holes.test.js test/workflow-escalate.test.js \
  test/workflow-run-client.test.js test/workflow-panel-client.test.js
npm test
node scripts/build-client.mjs --check
npm run lint
```

The engine half is `test/workflow-engine-escalate-holes.test.js`: the `escalate` tool in the
preset's tool table, the wait, the timeout and both caps, the question dying with the run or
the child, the `hole` call-site scan, the confirmed sites, the fan-out, repeat and nested
rules, and the replay of a fill on resume. The host half is
`test/workflow-escalate.test.js`: the card delivery, `workflow_answer` /
`workflow_fill_hole`, ownership, groups and subagents, and the run view extras.

## How it is built

- `ds-bot/src/workflow-engine/index.js` registers `escalate(question, evidence)` in the
  preset's tool table while `escalate` is on. DSH's subagent seam cannot give one child a
  tool of its own, so every Session of the preset sees it; a call from outside a live run
  gets a sentence and nothing else happens.
- A call from a child of a live run announces `anbot-workflow/escalate` and waits. The run
  ends the wait once: answered, timed out (`ANSWER_TIMEOUT_MS`, 10 minutes), past
  `QUESTIONS_PER_CHILD` (3) or `QUESTIONS_PER_RUN` (20), or voided when the run or the child
  stops. Only an answer is a success; every other end is an ordinary result, so the run goes
  on.
- `hole(name, prompt, scope)` is a script global beside the six. It may only be called in the
  script body, outside `parallel()` / `pipeline()`, once per name, and not from a fill. The
  confirmed sites are the `hole('<literal>')` calls `literalHoles` finds in the script; the
  guest reads the call's line and column from a stack frame, and the host checks the same
  list again. A computed name, a second call of one name, or a call from another line fails
  the run and says why.
- A fill runs in the same confined process with the same globals plus the bindings `scope`
  names; it may not bind a global, and it may not call `hole`. Its subagents count toward the
  run.
- `ds-bot/src/features/workflow/host/workflow-escalate.js` listens to the engine's four events and keeps what
  the run's view shows: `questions` / `holes` with `waiting`, `answered`, `no answer`,
  `cancelled` or `filled`. A question or hole of a running run is delivered to the Bot's
  session as a card (`role: 'question'` / `'hole'`, `workflowQuestion` / `workflowHole` in the
  message source); the chat draws it in `WorkflowAskCard`. The text the model reads names the
  run, the subagent or hole, the question or prompt, and how to call the tool.
- `workflow_answer(questionId, answer)` and `workflow_fill_hole(runId, name, code)` are team
  tools that exist only while their capability is on, behind the same own-chat / background
  task rule as `workflow_resume`: own chat and background tasks only, never a group, never a
  subagent, and only the Bot that ran the workflow. The answer is the result of the waiting
  `escalate` call; the fill runs at the hole.
- A resume replays a fill the journal already holds and does not ask the Bot again; a run
  interrupted while it waited at a hole waits there again.

## How to see it

On the bench with the mock model, a script with `hole('plan', …)` stops; run
`workflow_fill_hole` from the Bot's chat and the run finishes. A child that calls `escalate`
leaves a question card in the Bot's chat, `workflow_answer` returns the answer to the call,
and the run's card says what it waits on while it waits.

## Pitfalls

- The question card is drawn from the delivered message's source; no plugin record is written
  into the Session. The Bot answers with its own tool call below the card.
- A question or hole of a run the index does not keep, or of a run that already ended, is not
  delivered; the engine's own wait is what ends it.
- `workflow_answer` and `workflow_fill_hole` are registered per team, like `workflow_resume`:
  a profile without the capabilities costs no context for them.
- The confirmation card for a new script must list the holes; the engine checks the same
  list. A saved definition keeps the script bytes, so the list does not change under it.

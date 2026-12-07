# Workflow budget (#74): storage, metering, stopping and the two answers

A workflow definition can carry a token budget, and a Bot can carry the default budget for
the scripts it writes itself. Each subagent's measured tokens add to the run. When the run
reaches its ceiling, Anbot's engine starts no new subagent, the run card says the budget is
used up and waits for the user: **Continue** raises the ceiling, **Stop** ends the run
there. Nothing is estimated and nothing goes over the ceiling quietly.

## Run it

```sh
sh scripts/setup.sh --plugin-only          # from the worktree root, once
cd ds-bot
DSH_HARNESS="$PWD/dev/harness" npm test
node scripts/build-client.mjs --check
DSH_HARNESS="$PWD/dev/harness" npm run lint
```

The bench uses the mock model and `.dsh-test-<name>/`. Its token counts are fixed, so used
and the end total can be asserted. Start it with `dev/bench.sh <name> <port> <mock> reset`,
run `node dev/smoke.mjs <name> <port>`, and stop it with `dev/bench.sh <name> <port> <mock>
stop`; set `DSH_HARNESS`, `CONTEXT_WINDOW=100000` and `CHECK_RATIO=0.45` as in the README.
For the stop-and-ask path the bench must mount Anbot's engine: `ENGINE=anbot`.

## How it is built

- **Definition** (`src/host/workflow-definitions.js`): the header may carry `budget`, a
  whole positive token count. `cleanBudget` is the one reader; `formatDefinition` writes
  it, `parseDefinition` and `summaryOf` expose it, and `saveDefinition` accepts it. A
  malformed value in a hand-edited file reads as no budget.
- **Bot default** (`src/host/roster.js`): `bot.workflowBudget` is the ceiling for a
  temporary script that has no definition. `update-bot` takes a positive integer or `null`
  to clear it; leaving the field out keeps the saved value. A Bot itself cannot change it:
  only the user holds this limit.
- **Start** (`src/host/workflow-runs.js`): a by-name start and a rerun from a definition
  read the definition's budget at start time, so editing the header before the next run
  takes effect (an explicit `budget` in `workflow-run-again` wins for that run). A
  `workflow` call with no definition takes the Bot's default. The run's index row keeps
  `budget`; the approval card's `detail.workflow` carries it for the waiting card.
- **Handing it to the engine** (`src/host/workflow-budget.js`): the host arms a start's
  budget by Session and call (`workflowBudgetArm`), because DSH's start request names
  neither. A start the model asked for is armed when its call dispatches, after the user's
  approval, so the wait does not use up the arm's life. The engine asks for it by Session
  and script when the run starts. The arm expires 30 minutes after dispatch or when the
  tool result arrives; a start without a budget hands the engine nothing.
- **Metering**: `memberFacts` reads a child Session's `tokenUsage` when the member ends
  and recomputes `used` from the settled members (`syncUsed`). Recomputing, rather than
  adding to a counter, counts a member once even if it is read again. On `run-end`,
  `settle` writes the total to `tokens` and sets `used` to the same number, so the card's
  used count and the final record agree. A member still going is not counted; a member
  with no local Session (external executor) adds nothing.
- **The gate** (`src/workflow-engine/budget.js`): `RunBudget.admit()` is called before a
  subagent starts. Under the ceiling it returns at once. At it, the call waits on one
  shared gate; the run emits `anbot-workflow/budget` once with `{ used, limit }`. A subagent
  already going is left alone. `continueWith(addition)` raises the limit to
  `max(limit, used) + addition`, resolves the gate, and returns the new ceiling.
- **The answer** (`src/host/workflow-budget.js`): `continueRun` checks the entry is still
  waiting, validates the addition (one more budget when none is named), asks the engine to
  raise the ceiling, records the reached ceiling in `budgetReached`, clears `budgetAsk`,
  saves and returns the run view. `workflow-run-continue` is the channel endpoint. A stop
  while the question is open settles the run as `cancelled` with reason `budget`.
- **View**: `runView` and `summaryOf` add `budget`, `limit`, `used`, `asking` and `reached`
  (`budgetView`), so the chat card's poll and the state payload carry the same numbers.
- **Client** (`src/client/workflow-run.js`): `budgetOf` reads `limit` (falling back to
  `budget`) and `used`; `readBudget` reads a typed field (empty asks for one more budget,
  a non-count is refused). `BudgetBar` draws a 3px bar and two numbers (`Used {count}`,
  `Budget {count}`). It sits in the chat card's summary and lane header, in both waiting
  cards, and (via `workflow-panel.js`) in the right panel, monitor, run detail and
  definition facts. The question is a fold under the bar; on a closed card the two answers
  sit in the footer. No budget means no bar and no estimate.
- **Editing**: the save-workflow dialog starts from the run's budget and writes the edited
  ceiling (empty clears it). The Bot settings card writes `bot.workflowBudget` on blur or
  Enter; Escape puts the saved value back. Both validate with `readBudget`.

## Leaving room for #68 and #69

The stop-and-ask path ends at one question. The resume, journal and rewrite work is not
here, and its seam is explicit:

- `RunBudget` keeps one `gate` promise for the calls waiting at the ceiling; a resumed run
  would record that wait in the journal and restore the same gate.
- `BUDGET_EVENT` (`anbot-workflow/budget`) carries `{ used, limit }`; a journal would also
  write the stop as a run record and the answer as a later record.
- `continueRun` is the one place a continuation enters; a resume path can reuse it after
  reading back the run's record.

## Verify

`test/workflow-budget.test.js` checks the definition/Bot storage, the view fields, the
continue and stop endpoints, and the model cannot set a Bot's default.
`test/workflow-engine-budget.test.js` checks the gate, the event, a going subagent not cut
off, several waiters released together, and an unreadable Session adding nothing.
`test/workflow-runs.test.js` and `test/workflow-by-name.test.js` check metering, the
Bot default, a definition's budget read at start, and the stopped reason. The client tests
check the bar with and without a budget, the asking card and its two answers, the review
card's ceiling, the save dialog and the settings row. The smoke's named-workflow step
asserts the definition's budget reaches the confirmation card, the index row and the run
view, and `used` equals the final `tokens`.

## Pitfalls

- The engine's `budget` capability must be on (`ENGINE_SWITCHES`, opened by default in
  `dev/engine-patch.mjs` and `app/src/goal-patch.mjs`); with DSH's base engine there is no
  gate and no event, though storage and display still work.
- The bar lives in both the chat card's summary and its lane part; when a card is open the
  summary is clipped but still in the DOM, so selectors see two bars. The asking controls
  are only in the lane part while open, otherwise a hidden footer would offer a second
  Stop.
- `bot.workflowBudget` reaches the client through the Bot record in `state`, so the waiting
  card can show the Bot's default before the host has made a run; do not rename it without
  `BudgetBar`'s caller in `cells.js`.
- A continue needs the live engine handle. After a restart the run is interrupted, not
  waiting, so there is nothing to continue; the interface reports `bot/unavailable`.

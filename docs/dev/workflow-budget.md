# Workflow budget (#74): storage, metering and display

The first half of #74: a workflow definition can carry a token budget, each subagent's
measured tokens are added to the run, and the waiting card and the run card show used and
budget. Stopping at the budget and asking the user is not in this half: it needs Anbot's
engine (#67) and a later slice. Nothing in the interface says a run will stop.

## Run it

```sh
sh scripts/setup.sh --plugin-only --without-harness   # from the worktree root, once
cd ds-bot
DSH_HARNESS="$PWD/dev/harness" npm test
node scripts/build-client.mjs --check
DSH_HARNESS="$PWD/dev/harness" npm run lint
```

The bench uses the mock model and `.dsh-test-smoke/`; its token counts are fixed, so used
and the end total can be asserted. The bench prints a login URL with a token: never paste
it into a report or a commit. Start it with `dev/bench.sh smoke 3192 8892 reset`, run
`node dev/smoke.mjs smoke 3192`, and stop it with `dev/bench.sh smoke 3192 8892 stop`;
`DSH_HARNESS`, `CONTEXT_WINDOW=100000` and `CHECK_RATIO=0.45` as in the README.

## How it is built

- **Definition** (`src/host/workflow-definitions.js`): the header may carry `budget`, a
  whole positive token count. `cleanBudget` is the one reader; `formatDefinition` writes
  it, `parseDefinition` and `summaryOf` expose it, and `saveDefinition` accepts it. A
  malformed value in a hand-edited file reads as no budget. `saveFromRun` keeps the limit
  the run had, unless the caller names another.
- **Bot default** (`src/host/roster.js`): `bot.workflowBudget` is the limit for a temporary
  script that has no definition. `update-bot` takes a positive integer or `null` to clear
  it; leaving the field out leaves the saved value alone. Both defaults are unset; an
  unset budget has no limit and no card.
- **Start** (`src/host/workflow-runs.js`): a by-name start and a rerun from a definition
  read the definition's budget at start time, so editing the header before the next run
  takes effect (an explicit `budget` in `workflow-run-again` wins for that run). A
  `workflow` call with no definition takes the Bot's default. The run's index row keeps
  `budget`; the approval card's `detail.workflow` carries it for the waiting card.
- **Metering**: `memberFacts` reads a child Session's `tokenUsage` when the member ends
  and recomputes `used` from the settled members (`syncUsed`). Recomputing, rather than
  adding to a counter, counts a member once even if it is read again. On `run-end`,
  `settle` writes the total to `tokens` and sets `used` to the same number, so the card's
  used count and the final record agree. A member still going is not counted; a member
  with no local Session (external executor) adds nothing.
- **View**: `runView` and `summaryOf` add `budget` and `used` to the run summary and the
  live list, so the chat card's poll and the state payload carry the same numbers.
- **Client** (`src/client/workflow-run.js`): `budgetOf` returns null without a positive
  budget or a non-negative used count; `BudgetBar` draws a 3px bar and two numbers
  (`Used {count}`, `Budget {count}`). It sits in the chat card's summary and lane header,
  in both waiting cards, and (via `workflow-panel.js`) in the right panel head, the
  monitor head, the run detail summary and the Definition tab. No budget means no bar and
  no estimate. Color follows the prototype: green, amber from 80%, red from 90%.

## Verify

`test/workflow-runs.test.js` checks the Bot default, a settled vs. running member,
`used === tokens` at the end, the stored row, and a run without a budget; it also changes
a definition's budget between runs, and checks a definition without a budget does not
inherit the Bot default. `test/workflow-by-name.test.js` checks the approval detail,
index row and run view carry the definition's budget. The two client tests check the two
numbers on open and closed cards and both waiting cards, and no bar without a budget. The
smoke's named-workflow step gives the definition a 50k budget and asserts the confirmation
card, the index row and the run view carry it, and `used` equals the final `tokens`.

## Pitfalls

- There is no form for editing a saved definition's budget yet: the header is read at run
  time, so the supported way to change it is editing the `.wf.js` header (or saving the
  definition again through `workflow-run-save` with a `budget`). `workflow-run-again` also
  accepts a per-run `budget`.
- `bot.workflowBudget` reaches the client through the Bot record in `state`, which also
  means a Bot's own chat passes it to the waiting card through the cell roster; do not
  rename it without `BudgetBar`'s caller in `cells.js`.
- The bar lives in both the chat card's summary part and its lane part; when a card is
  open the summary is clipped but still in the DOM, so selectors see two bars.
- Budget display changes no prompt or tool text, so the smoke's in-place compaction sizes
  need no re-measurement for this slice.

# Workflow run card

A Bot starts a DSH workflow through the `workflow` tool; the chat shows a card for the run. Open
it is a lane per phase; below 480px of chat width it is a vertical step flow. The review card that
asks the user to start a workflow follows the same shape at that width.

## Run and check

```sh
cd ds-bot
npm run build                       # src/client -> client.js
node scripts/build-client.mjs --check
npm test                             # unit tests; also fails if client.js is stale
npm run lint
# from the worktree root:
DSH_HARNESS="$PWD/ds-bot/dev/harness" sh scripts/gate.sh
```

`test/workflow-run-client.test.js` mounts the real React card in jsdom. It covers the step flow's
six-step window around the running step, the expand/collapse footer, the three point states, the
waiting rows of a pending phase, and the review card's waiting plan.

## How it is built

`ds-bot/src/features/workflow/client/workflow-run.js` has the card, its CSS (`RUN_CSS`) and the host read
(`useRun`). The host side is `ds-bot/src/features/workflow/host/workflow-runs.js`: it folds the Session log events
(`tool-workflow/run-start`, `agent-start`, `agent-end`, `run-end`) into one view.

- `WorkflowRunCell` measures the chat slot, not the card: the card is narrower than the slot when
  a few phases fit. `useNarrowSlot` sets `narrow` at a slot width below 480. One boolean, so the
  form changes once at the threshold; the run data and the open/closed choice are outside it.
- `RunStepFlow` builds one row per member plus a heading per phase (`phase title · n steps`) and a
  waiting row for a phase with no member yet. Collapsed, it shows six member rows; the two before
  the last running member stay in view and the rest wait behind one button. Expanded, it shows all
  rows and the button folds it back. The state lives in `RunCard`, so measuring the card again
  does not lose it.
- A member label is `role · agent` in both forms: a step row shows it as the shell gives it, the
  same order as the wide card. A row shows the member's duration, `Now`, or the state word.
- `WorkflowReviewCell` renders nothing until its approval exists, so the width hook takes
  `shown` and starts observing when the slot first appears. Its narrow plan is one hollow-dot row
  per declared phase, no durations, and the footer keeps `{count} waiting`.

## How to see it in the app

The desktop app loads `app/node_modules/ds-bot` (a `file:` copy), so after every build sync it:

```sh
cd app && node --input-type=module -e "import { syncDsBotPackage } from './scripts/before-pack.mjs'; console.log(await syncDsBotPackage({ appDir: process.cwd() }))"
```

Throwaway run with the mock model:

```sh
MOCK_PORT=8863 node ds-bot/dev/mock-llm.mjs
ANBOT_HOME=/tmp/<x>/home ANBOT_SHELL_DATA=/tmp/<x>/shell \
  DEEPSEEK_BASE_URL=http://127.0.0.1:8863/v1 DEEPSEEK_API_KEY=mock-key \
  <electron> app --remote-debugging-port=9463
```

The throwaway home creates the default Chief. Pick a model in its first chat, then send
`跑评审工作流`; the mock starts `REVIEW` (five phases, 26 subagents, about nine seconds). The
review card appears first; press `开始运行`, then drive the window over CDP
(`Emulation.setDeviceMetricsOverride`) at 800, 430 and 375 CSS px. Blur the focused element before
each screenshot. The four checked-in images are in `docs/design/screenshots/workflow-run/`.

## Pitfalls

- **The card renders nothing before its approval.** A hook effect that runs once on mount has no
  slot to observe; pass the hook a `shown` flag so it starts when the card does.
- **Measure the slot, not the card.** A narrow card with an explicit `min(800px, 100%)` width plus
  its padding is wider than the slot and scrolls sideways. The narrow path leaves width to the
  block so the padding stays inside the slot.
- **`#55`'s sample in `docs/design/workflow-run.html` follows the code.** The 375 sample was
  adjusted for the narrow header (the workflow name and facts hidden, state at 13px), the heading
  wrapper and the `data-first` line rule. Keep them in step when either side changes.

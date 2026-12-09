# Chat status bar

While a Bot works, the chat shows a status bar instead of the old "is typing…" row: one row per step
of the running turn, with the turn's stars beside it, folding into one line when the turn is done.
The words come from the turn's own Session events, so every row names a real call and its result.
The issue is #161; the design note is [docs/plans/2026-12-06-status-bar.md](../plans/2026-12-06-status-bar.md).

## Run and check

```sh
cd ds-bot
npm run build                        # src/client -> client.js; commit both
node scripts/build-client.mjs --check
npm test
npm run lint
```

The feature's tests:

```sh
export DSH_HARNESS="$PWD/dev/harness"
node --import ./test/harness-resolve.mjs --import ./test/drain.mjs \
  --test test/status-model.test.js test/status-bar.test.js test/star-cluster.test.js test/mock-llm.test.js
```

`status-model.test.js` feeds Session events and checks what each row says and how a turn ends;
`status-bar.test.js` mounts the real component in jsdom and covers the open card, the folded line,
the quiet turn, errors, stops, a partial window, the reduced-motion and narrow cases, a room's own
line and one line per working member. `star-cluster.test.js` checks the 40×30 twelve-star cluster.

## How it is built

- `ds-bot/src/features/reply-view/client/status-model.js` reads the running turn's events with `traceOf` and names each
  call with `placeOf` / `teamActivityOf`, the same read the star map uses. `turnStatusOf` returns
  `{ state, turn, partial, startAt, endAt, rows, count, worked, current }`; a row is one step with
  `say`, `kind`, `action`, `state`, `outcome`, timing, the model's own `thought`, a command's
  `exit` code and a fixed wording chosen by the row's own id. Context messages (`user/message`
  whose `source.kind` is not `user`) become `kind: 'context'` rows, ordered by their event `seq`
  among the step rows.
- `ds-bot/src/features/reply-view/client/status-bar.js` mounts the card into the shell's chat column, right after the
  running turn's process row. The open card is the owner's running-turn list: one row per step
  with a kind icon, the kind's name, the step's short label and its result (a failed command's
  exit code in red). It draws the latest `OPEN_ROWS` (six) rows and counts the rest above; the
  folded line keeps the approved star cluster and summary. It subscribes through
  `actions.starSessionSource(sessionId)`; the source can bind a moment after the chat opens, so it
  retries until it is there. Only events from the turn's `turn/start` are kept, and a streamed
  chunk adds no durable event, so the turn is read again only when a durable event arrives; a
  300-step turn reads in a few milliseconds.
- `ds-bot/src/features/reply-view/client/chat-flow.js` holds the chat-column lookup shared with the old activity row.
- `ds-bot/src/features/star-map/client/star-cluster.js` is the folded cluster: twelve spots in a 40×30 box, the last
  twelve stars, a quiet twinkle. It is a separate component on purpose, so a later effect can
  replace it without touching the bar's layout.
- `ds-bot/src/features/team-board/client/activity-row.js` picks the look from the `workStatus` pref: the status bar by
  default (`star`), the older `full` and `compact` rows for anyone who chose them.
- A room takes one line per member at work from `work.rooms[room.id]`: the member's mark, the star
  of its current call, the model's own words for the step or the call's wording, and its own clock.

## The states

- **Start**: before the first step is known the bar is one line saying the Bot is working.
- **Tool call**: a row per step while it runs; its note or "nothing new for 2 minutes" under it.
- **Waiting for the model**: one thinking row, with one of a few wordings of that same fact.
- **Turn done**: the card holds the last result for a moment, then folds into a summary counted
  from its rows; a turn that only talked leaves no line.
- **Failed / stopped**: a failed row says where and why; a stopped turn marks the step it stopped
  at, and keeps the steps that finished.
- **Reduced motion**: the card and rows only fade; the fold does not slide.
- **Background**: moving a turn to the background folds the card into its line at the end of the
  column; it stays there until the next turn, and the background task notifies when it is done.
- **Typing rows**: the bar replaces the older `{name} is typing…` row; where the bar is the
  chosen look, a group cell leaves those rows out, so a member is not shown twice.
- **Narrow column**: container queries drop the background button, then the step count, then the
  clocks; nothing overflows.

## Bench check

```sh
cd ds-bot
export DSH_HARNESS=/path/to/deepseek-harness CONTEXT_WINDOW=100000 CHECK_RATIO=0.45
sh dev/bench.sh g1 3307 9307 reset
# open http://127.0.0.1:3307 and send one Bot a message that starts with 依次, for example:
#   依次
#   说 先看一眼说明
#   read {"file_path":"notes.md"}
#   bash {"command":"npm test","description":"Run the tests"}
#   edit {"file_path":"notes.md","old_string":"old","new_string":"new"}
#   bash {"command":"npm test","description":"Run the tests again"}
# Read the page's own text and sizes (data-say, data-outcome, the .bt-status sizes), not a picture.
# Check the open card, the folded line after the turn, the error turn, the narrow chat and both
# themes. Screenshots go to docs/design/screenshots/status-bar/.
sh dev/bench.sh g1 3307 9307 stop
```

The mock's `依次` message makes each `<tool> <json>` line its own step, each after the last result;
`说 X` / `想 X` above a call is said or thought with it. Do not add script branches the mock does
not already have; if a state needs one, add the smallest branch and a test in
`test/mock-llm.test.js`.

## Traps

- `client.js` is generated: change `src/client/`, run `npm run build`, commit both. Do not build
  while another source change is uncommitted.
- The bar's seat is put back whenever the shell redraws the column; a seat that is itself the anchor
  is left alone, or the observer keeps asking.
- A window that starts inside the turn has no `turn/start`: the bar marks it partial and claims no
  step count. Do not count what the window cannot see.
- The folded line's clock runs from `work.turns[sessionId]` when the host knows it, else from when
  this window saw the run begin; it never counts up after the turn ended.

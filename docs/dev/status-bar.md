# Chat status bar

While a Bot works, the chat shows a status bar instead of the old "is typing…" row: one line that
says what the turn is doing now, as wide as its words need, with the turn's stars beside it. It
opens into a card with one row per step of the running turn. The words come from the turn's own
Session events, so every row names a real call and its result.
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
  among the step rows. It calls `placeOf` with `full`, so the bar keeps what the model wrote whole
  (the star map still clips its own labels). A result the star map would quote from the tool's own
  text (`Output: {text}`, `Failed · {line}`) is left out, and a file is named in full.
- `ds-bot/src/features/reply-view/client/status-bar.js` mounts the bar into the shell's chat column, right after the
  running turn's process row. It is folded by default: `width: fit-content`, never wider than
  480px, one line saying the step the turn is on (its own words when they fit in 40 units, else
  the kind of step) or the summary once the turn is over. The open card is the owner's
  running-turn list: one row per step with a kind icon, the kind's name, the step's short label
  and its result (a failed command's exit code in red); it is `min(100%, 480px)` wide, draws the
  latest `OPEN_ROWS` (six) rows and counts the rest above. Nothing in the sheet uses
  `text-overflow`: what the model wrote wraps. A card the person opened stays open until they
  close it or a new turn begins. It subscribes through
  `actions.starSessionSource(sessionId)`; the source can bind a moment after the chat opens, so it
  retries until it is there. Only events from the turn's `turn/start` are kept, and a streamed
  chunk adds no durable event, so the turn is read again only when a durable event arrives; a
  300-step turn reads in a few milliseconds. A burst of events is published on the next frame,
  with a 100 ms timer behind it: a window that is covered or minimised draws no frame, and
  without the timer the bar would sit on the last turn it saw until the window came back.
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
- **Turn done**: the line says the summary counted from its rows; a card the person opened stays
  open; a turn that only talked leaves no line.
- **Waiting for a decision**: a turn that ended with its question card on screen says so. The line
  reads "Waiting for your answer"; the open card's title is "This turn stopped for you to decide."
  and its row keeps the whole question, with a list that has no height limit.
- **Failed / stopped**: a failed row says where and why; a stopped turn marks the step it stopped
  at, and keeps the steps that finished.
- **Reduced motion**: the card and rows only fade; the fold does not slide.
- **Background**: moving a turn to the background folds the card into its line at the end of the
  column; it stays there until the next turn, and the background task notifies when it is done.
- **Typing rows**: the bar replaces the older `{name} is typing…` row; where the bar is the
  chosen look, a group cell leaves those rows out, so a member is not shown twice.
- **Narrow column**: container queries on the bar's seat drop the background button, then the step
  count, then the clocks; nothing overflows.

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
- Nothing in the bar is cut off: no `text-overflow` anywhere in the sheet. A folded line that
  cannot say a long command, path or question in one line says the kind of step instead; the whole
  of it is in the open card.
- The bar never quotes a tool's own output. A result that is only the tool's text (a one-line
  output, the first line of a failure) is left out; add a counted reading in `status-model.js`
  rather than showing the text.
- Do not let the bar's state hang on `requestAnimationFrame` alone. A covered window draws no
  frame, and a real run on 2026-12-11 showed the bar sitting on the last turn it saw for a whole
  turn. Keep the timer behind the frame.

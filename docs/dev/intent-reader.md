# The intent reader (#113, host half)

One model call reads a user's message in Anbot's or a lead's private chat before the
Bot's turn starts. It says chat or task; for a task it fills the six fields a lead works
from. The interface half renders the card and the "done / change it" actions; this half
owns the trigger, the call, the fixed shape, the record, the cap and the work attachment.

## Run it

- Unit tests: `cd ds-bot && DSH_HARNESS="$PWD/dev/harness" node --import ./test/harness-resolve.mjs --import ./test/drain.mjs --test --test-timeout=120000 test/intent.test.js`
  (or run the whole suite with `npm test`).
- The mock model answers the reader from `ds-bot/dev/mock-llm.mjs` (`intentAnswer`): a
  message with work wording gets a task object whose lead is the first Main Bot on the
  prompt's roster; anything else gets `{"version":1,"kind":"chat"}`.
- Smoke steps at the end of `ds-bot/dev/smoke.mjs` ("intent reader:…") cover chat without
  a card, a task card with six fields, the work carrying it, a correction winning and the
  daily cap stopping the call.

## How it is built

- `ds-bot/src/features/composer/host/intent.js` installs an `agent/pre-step` listener. At step 1 of a turn,
  if the session is the current own chat of a Main Bot (not a group, subagent, background
  task, professional Bot or read-only host), it reads the last `source.kind === 'user'`
  message, once per turn.
- The call is `ctx.llm.stream` with no tools and the prompt in
  `ds-bot/src/features/composer/host/intent-prompt.md`; messages carry a `tagUsage` tag
  `{ sessionId, kind: 'intent' }`, so `usage.js` meters it. The route is the Bot's API
  model, else the team's default model.
- `parseIntentOutput` accepts only version 1 and the fixed keys. A task lead must be a
  Main Bot id from the roster; anything else becomes `{ botId: null, reason }`. Invalid
  JSON, a bad shape or a failed call records `kind: 'unreadable'` with a short error.
- Every read appends one `plugin:anbot/intent` session record right after the user message
  it read (`INTENT_RECORD` in `ds-bot/src/host/constants.js`), and one record in
  `state.intents`. DSH's `appendPluginRecord` writes it and marks it ignorable, so a start
  still reads the chat back. A chat and an unreadable answer show no card; `parts.js` turns
  a task record into a `kind: 'intent'` chat item via `intentItemOf`.
- `state.intent` is `{ on?, tokensPerDay, day, used }`; `on` is absent when on (the default
  is on), `day` is the local date, `used` sums the usage chunk of every read and resets on
  a new day.
- `delegate_work` asks `rt.intentForTurn(session, turn)` for the turn's task intent and
  passes it through `dispatchDelegation` to `openWork`; works opened by a background
  handoff get it through `setWorkIntent`. The work keeps `work.intent`
  (`{ id, six fields, tokens, corrected, corrections }`), and closed works keep it too.
- `intent-correct` (user channel only) appends a `plugin:anbot/intent-correction` record,
  updates the intent and every open or closed work made from it. `intent-config` /
  `intent-usage` are reads (in `READS`); `intent-set` writes the switch and cap.

## Verify

- Focused: `test/intent.test.js` covers chat/no card, six fields, unreadable, failed call,
  roster/lead, per-turn, group/subagent/task/professional, off/cap/read-only, correction
  on open and closed works, the four channel endpoints and `task-detail.intent`. It writes
  into a real DSH session, with a real user message ahead of the record, and reads the log
  as a start does: DSH's own `validateStoredEvents` over it, then into a session again,
  where the task is still a card.
- End to end: run the bench smoke command from `AGENTS.md` with free ports. The reader
  adds one model call to each user message in a Main Bot's private chat, so `settle()`
  takes slightly longer; the smoke's step timeout is unchanged.

## Pitfalls

- Do not add `intent_id` to the `delegate_work` tool schema: the host attaches the turn's
  intent itself, and changing tool text moves the prompt-length calibration of the
  in-place compaction smoke step.
- **A line of our own in a chat is a plugin record, never a bare event type.** DSH takes a
  bare type as it is written, and at the next start refuses to read the whole log (“contains
  event type … unknown to this harness and not marked ignorable”). The first version wrote
  `intent` and `intent-correction` that way, so a Main Bot's chat did not open again after a
  restart (#152). Write through `appendPluginRecord` with a `plugin:` type; check with
  `validateStoredEvents` over what was written. A fake session whose `append` takes any
  type hides this, and the smoke starts a bench once and never reads a log back.
- Chat and unreadable reads still cost tokens and count against the cap; do not skip
  `addUsage` on a failed parse.
- The correction must update `state.works` and `state.closedWorks`; a closed work drops
  out of `state.works`, but the lead may still open its detail.

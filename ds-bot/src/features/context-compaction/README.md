# Context compaction

Making room in a long Bot conversation in place, by an Anbot checkpoint that keeps every
message to the Bot word for word. This module owns that layer; the checkpoints module
owns the other half, moving the conversation on to a fresh part.

## What it owns

- The DSH compaction engine wrapper (`ORIGINAL_COMPACT`). On a Bot Session, DSH's own
  automatic pressure compaction and overflow compaction do nothing, `/compact` is refused,
  and the only range DSH still asks for (the one a model switch needs to fit the new
  window) is answered with an Anbot checkpoint. Every other Session, subagents included,
  is untouched.
- The checkpoint writer: the summary for a Bot Session, with the messages to the Bot
  carried word for word under `## Messages to you, word for word`.
- The decision and the condensing: the steward call, the in-place condense (`compactNow`, or
  `compactRegion` with a retained verbatim tail before a step past the hard line), and the
  tool-result pruning that runs before either, whatever the switch says.
- The end-of-turn check that asks whether a part is past its check line.

## The switch, and the order it decides in

The feature is `anbot:context-compaction`, on the plugins page. Both states read the same
check at the end of a turn; they differ in what happens once a part is past its check line.

On (default), at the end of a turn past the check line:

1. Prune oversized tool results (no model call, reversible; the outputs stay in the log).
2. If the part is still past the line, ask the steward, once: is the work at a stopping
   point (`switch`) or still under way (`compact`)?
3. `compact` → condense the older messages in place into an Anbot checkpoint, and go on in
   the same part. `switch`, no usable answer, or a failed condense → the part moves on to a
   fresh part, which the checkpoints module does with a handoff package that carries the
   user's messages word for word.

Off:

1. Tool-result pruning still runs: it asks no model and loses nothing (the outputs stay in
   the log), so it is not part of this switch.
2. The steward is never asked; no model call is spent on a decision already made.
3. The part always moves on to a fresh part at its check line, with the same handoff
   package. Nothing the user said is lost, and DSH's own compaction stays neutralized, so
   exactly one mechanism ever touches a Bot conversation.

A part that still runs a workflow is left alone while the switch is off: moving it on would
stop the workflow, and making room in place is exactly what is off.

The checkpoint writer itself stays in place in both states: DSH's range requests for a model
switch must still be answered, or switching models would fail for a switched-off plugin.

## Where the pieces are

- `host/compaction.js` — the implementation, installed with the runtime pieces it needs.
- `host.js` / `client.js` — the public entries other modules import from.
- `client/notice.js` — the notice a surface shows while the switch is off.

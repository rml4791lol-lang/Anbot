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
- The end-of-turn check that asks whether a part is past its check line, and the next step
  of the turn that starts first, where that check runs instead when it lost the part.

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

## When the next turn starts first

The check runs from the idle edge, and a Bot that keeps working often starts its next turn
while the check is still in its first await. The check is not dropped then: the part owes it,
and the next step of that turn runs it before its own model call. That is the only place it
could run at all — an idle check takes maintenance, which a running turn holds — so a Bot
with queued work makes room as it goes instead of only once the user stops.

What a step does with it is narrower than what the end-of-turn check does:

- **The check line is the gate, not the target.** The step starts at `lines.check`, and the
  condense is the in-turn one, whose own target is `lines.hard` — the call a step past the
  hard line already makes. Below the hard line the checkpoint can therefore still leave the
  part above its check line; the part just grows on from there.
- **Below the hard line it only makes room.** It asks no steward there: the answer could
  not change what happens, because moving the part on is the end-of-turn check's decision,
  at a stopping point. At or past the hard line the step asks the steward and can move the
  part on, exactly as any step past the hard line always has. A part still running a
  workflow makes room there without a steward call, as it does at its check line.
- **One debt per part.** The step that runs it settles it, and only a check that lost the
  part sets it again.
- **Off owes nothing.** Switched off, no debt is registered, so a step is the one it always
  was: below the hard line it leaves the part alone, and at or past the hard line it prunes
  oversized tool results and can move the part on, asking no steward.
- **A part on a local agent CLI owes it too.** Such a part cannot be condensed mid-turn —
  the CLI owns its own steps and its maintenance — so the debt is settled at the next idle
  edge instead: the decided condense runs before any new steward question, and takes the
  CLI's maintenance at once.
- **It never asks twice for one part size.** What the condense leaves behind is the new
  base, so the part has to grow by a quarter of the check line before it is checked again.

The checkpoint writer itself stays in place in both states: DSH's range requests for a model
switch must still be answered, or switching models would fail for a switched-off plugin.

## The star map's own words for the range a checkpoint replaces

A checkpoint already says what still matters. It also carries one section in the star
map's language, so a model can tell which turns the summary stands for and where to read
any of it back:

    ## This range on the star map
    - Turns 12-14 (seq 1204-1398): 37 steps, 2 places (app/electron-builder.yml, ds-bot/scripts/build-client.mjs); 31 ok, 4 failed.
    - Read any of it back word for word with read_own_chat (search, or around an anchor).
    (star-fold v1 f2 t1 turns 12-14 seq 1204-1398)

The turns, the seq numbers and the places are the ones `read_star_map` and
`read_own_chat` use, so the two can be read side by side. The last line is a mark: it is
enough to rebuild which turns were folded when the ledger is gone.

Four rules hold it in place:

- **It only describes.** The range is the one this module is already condensing; the
  section never picks one, and the range DSH asks for on a model switch is passed
  through untouched. Nothing here asks the steward a second question.
- **It costs no model call.** The summary is still the one request through
  `summaryThrough`; the section is written from the session's own events.
- **It is dropped first.** Before `kept` (the user's messages word for word), before the
  tool trail, before the recent exchanges. A checkpoint never shrinks those to keep it:
  when the budget does not fit, the section goes and the text is the one this module
  wrote before the section existed, byte for byte.
- **It is absent when the switch is off.** Off means `decide()` returns `switch` and no
  checkpoint is written at all, so there is nowhere for a section to go and nothing
  writes a row. The same holds for the range of a model switch, which carries none.

A turn still under way is counted, not named: the map names a turn once its last step
has an outcome. A checkpoint whose range holds nothing finished carries no section.

The rows live in `<home>/star-fold/<sessionId>.jsonl`, one per checkpoint, append-only,
and a row that cannot be written is warned and never costs the checkpoint.
## Where the pieces are

- `host/compaction.js` — the implementation, installed with the runtime pieces it needs.
- `host.js` / `client.js` — the public entries other modules import from.
- `client/notice.js` — the notice a surface shows while the switch is off.

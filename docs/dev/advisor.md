# Advisor (#111)

One configuration layer on a Bot: another model or Bot reads the evidence the Bot left
in a Session and returns a fixed-format opinion of at most five notes. It is not a new
Bot type and adds no agent runtime. Issue #111.

## Run and verify

```sh
cd ds-bot
npm test                               # includes test/advisor.test.js
node scripts/build-client.mjs --check
npm run lint
```

From the worktree root, the full gate is `DSH_HARNESS="$PWD/ds-bot/dev/harness"
sh scripts/gate.sh`. A change to `index.js`, `src/host/` or `src/features/advisor/`
also runs the smoke bench; the host tests exercise the real Session record and the
channel endpoints. The smoke bench has its own advisor block at the end of
`dev/smoke.mjs`: it turns the advisor on for the Chief Bot with a model target, sends
one turn, and checks that the model was asked, that every ask is counted and leaves one
opinion in the looked-at Session and one in the saved team, that no turn is looked at
twice, and that a `tokensPerDay` limit equal to the spend stops the next look.

## How it is built

- `src/features/advisor/host/advisor-config.js` — the cleaned `bot.advisor` record, its
  defaults, the target in effect (a saved model or Bot, else `managers[0]`), and the
  local day key. Anbot and the other Main Bots have no manager and must name a target
  themselves.
- `src/features/advisor/host/advisor-prompt.js` — the English system prompt. It asks for
  one JSON object with `items[]` (`must` / `suggest` / `optional`, each with a reason).
  `ADVISOR_MAX_ITEMS` in `advisor.js` and the data contract say the same five; a test
  holds all three.
- `src/features/advisor/host/advisor.js` — the host module: the five notices, the review,
  usage, the opinion record, and the `advisor_adopt` tool. `src/shared/advisor-records.js`
  holds the record names both the host and the trace import.
- `src/shared/star-model.js` and `src/shared/star-trace.js` — the digest and the trace.
  The host and the star-map page read the same copy; a look's opinion and adoption fold
  into the turn it looked at (`turn.opinions`), and a turn that began with advisor notes
  says so in the digest instead of repeating the notes.

### One look, one host-consumed call

Every look is one documented `ctx.llm.stream()` call outside every agent loop, through
the route of the chosen model or Bot (`assembleLlmStream`;
`src/features/models/host/models.js` resolves the provider and model). Options: provider,
model, system, messages, the route's maxTokens, reasoning effort `off` when offered,
signal, `purpose: 'advisor'`, optional sessionId, and no tools. The host reads the JSON
itself.

A Bot target is asked the same way, on that Bot's own model route, with its instructions
in the system prompt. The reply is consumed by the host: nothing is delivered to the
advisor Bot, its own chat is not written, no exchange is opened, and it is never woken.
This is what keeps a Bot advisor from looping through its own inbox. A Bot that runs on a
local agent cannot advise: its route is undefined, so `advisor-set` refuses that target
and says why; the same refusal covers a Bot with no model and no team default.

The prompt text is the digest of the latest turns (whole turns, newest first, within
`ADVISOR_DIGEST_CHARS`), plus the changed-file list and a cut of the latest test output
when `scope` allows it. The full Session text is never sent.

### The five moments

| Trigger | Real event | Registered in |
|---|---|---|
| `plan` | a group Goal or lead Goal starts, or a checked delegation is sent | `src/features/goals/host/goals.js`, `src/features/lead/host/lead-goal.js`, `src/host/tools.js` |
| `stage` | a group Goal or lead Goal passes a stage | `src/features/goals/host/goals.js`, `src/features/lead/host/lead-goal.js` |
| `turnEnd` | `agent/turn-stopping` | `src/features/advisor/host/advisor.js` |
| `failure` | `agent/error`, a work entering needs-review or stalling, an approval left open past `ADVISOR_APPROVAL_STUCK_MS` | `src/features/advisor/host/advisor.js`, `src/features/dispatch/host/handoffs.js`, `src/features/approvals/host/approvals.js` listener |
| `manual` | the `advisor-review` channel endpoint | `src/host/channel.js` |

Each moment has its own switch in `triggers`; `skipReason` returns `disabled` before a
call is made. `plan`, `stage`, `turnEnd` and `failure` share `limits.perTurn` per
Session and turn; a manual look is not counted. `limits.tokensPerDay` counts every
look's real usage and clears at local midnight.

### Delivery and records

- `show` only records the opinion; the user sees a card.
- `send` hands the notes to the model in the running turn (`inject`) or to an idle Bot
  (`followup`) as a sourced user message (`anbot-advisor`).
- `block` also cancels the running turn when any note is `must`. The card learns that
  the turn stopped from the state index, so the stop is set before the index is saved.
- The opinion is one `plugin:anbot/advisor-opinion` record in the looked-at Session,
  written with `appendPluginRecord` so a start reads the chat back. The state index
  (`state.advisorOpinions`) is what the channel and the cards read.
- Adopting notes from a card delivers the adopted notes to the Bot as the user's
  instruction, with `audience: 'user'`, and records `state.advisorAdoptions` and a
  `plugin:anbot/advisor-adopted` record only after the delivery succeeded. A failed
  delivery leaves the note unadopted and says so on the card, so the same note can be
  sent again. The chat draws one "Adopted N advisor notes" line instead of the note text;
  the digest does the same.
- `advisor_adopt` is served only to a Bot whose advisor is on; the Bot records what it
  acted on.

### Interface

- The Bot details drawer has a flat Advisor section under Model; Settings has it as a
  card after Model. The section has the on/off switch, the target picker, the five
  moment switches, Read scope, Notes destination, limits, today's usage and the manual
  button.
- An opinion on a closed turn sits on that turn's tail; one on an open turn stays above
  the composer until the turn closes. A note that was adopted is marked in place.
- The star map draws a four-point star by the request of a turn an advisor looked at:
  hollow while a note is unadopted, filled once all are. `promptLabelOf` names an
  advisor or adopted request instead of printing the note text.

## Pitfalls met

- A plugin record must be written with `appendPluginRecord`; a plain `session.append()`
  of an unknown type makes the Bot's chat fail to open next time.
- The advisor's answer is bounded after parsing, whatever the model returned: at most
  five items, reasons at 240 characters, places at 120. The output budget is the route's
  own maxTokens.
- The digest must not carry the notes an advisor handed the turn or the notes the user
  adopted; `traceOf` marks both sources and the digest names them instead. An adoption
  may be recorded in a later turn than the opinion; the trace keeps opinions by id.
- The stuck-approval watch is a listener on approvals, so
  `src/features/advisor/host/advisor.js` must be installed after
  `src/features/approvals/host/approvals.js` in `MODULES`; a listener subscribed before
  the module exists is never called.
- A look that fails is the advisor's failure, never the Bot's: `review` catches it and
  returns `{ reviewed: false, reason: 'failed' }`.
- The hold that allows one look per turn is keyed on `sessionId:turn`
  (`src/features/advisor/host/advisor.js`), so `limits.perTurn` lets a second turn be
  looked at: a handoff into a fresh part, a self-repair follow-up, or the next user
  turn after a condense in place. Only the handoff puts the two opinions in two
  Sessions.

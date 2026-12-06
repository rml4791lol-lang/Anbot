# Build a Bot from a draft card (#98)

The user says one sentence to Anbot; Anbot's own model sorts out the six things a
Bot needs and calls `propose_bot`; a card in that chat shows the draft. Nothing is on
the roster until the user presses Agree on the card. A change on the card goes back to
Anbot as one user line and `revise_bot_proposal` moves only the named fields. Forget it
drops the draft and creates nothing.

The old roads stay open beside the card (issue #115): the user's create form and a
lead's `create_bot` are untouched, and only Anbot's own chat offers the card.

## Run and verify

```sh
cd ds-bot
DSH_HARNESS="$PWD/dev/harness" node --import ./test/harness-resolve.mjs \
  --import ./test/drain.mjs --test test/proposals.test.js test/proposal-card.test.js test/mock-llm.test.js
```

The web bench, with the mock model:

```sh
export DSH_HARNESS=/Users/.../deepseek-harness-rc5 CONTEXT_WINDOW=100000 CHECK_RATIO=0.45
sh dev/bench.sh g31 3302 9302 reset
# In the browser: send 帮我建一个写文案的 Bot to Anbot's chat.
sh dev/bench.sh g31 3302 9302 stop
```

The mock answers that sentence with `list_bots`, then `propose_bot`; a line on the
card such as `名字：拾贝` or `Lead: 侦察` becomes `revise_bot_proposal` with only
that field. A chat with no draft reads the same line as a plain message.

A fresh bench has Anbot alone, and Anbot leads only research and thinking Bots
directly. An industry Bot such as the writing Bot above needs an existing lead first:
make a second Main Bot with the old form and the settings' "Make Main Bot" action (or
`set-main` on the Bot). This slice does not create a new lead; design §12.5 keeps that
as its own request.

Screenshots live in `docs/design/screenshots/build-bot/`: light, dark, narrow
(760 px), the detail layer, a revision, the created line, and a dropped draft. Measure
the card and the slot in the running page; the narrow card is one column and the page
does not scroll sideways.

## How it is built

- `src/host/proposals.js` owns the records and the two tools. A record is whole:
  `cleanProposals` drops torn entries at load and keeps at most 200, the settled ones
  first, so a draft still waiting for the user is never the one that goes.
- `propose_bot` reads the six things from its arguments: `leads` (existing Main Bots,
  the first owns it), `spec` (the seven-field job contract, `domain`,
  `notResponsible` and `dod` required), `first_tasks` (exactly two with done and
  evidence), `skills` (at most five, checked against the live catalog now), `model`,
  `work_dir` and at most one `ask`. A name may be left out; it then takes the usual
  default name in the interface language, numbered while taken.
- The checks are the design's: Anbot leads a professional Bot directly only when it is
  research or thinking and under the direct cap (§10.2); a local agent is the user's
  choice, so it must be the one `ask`; a name cannot repeat a Bot or another waiting
  draft. The old form's English and Chinese host errors translate like the rest.
- `revise_bot_proposal` targets a draft by id, by the quoted name in the user's line,
  or the newest waiting draft in the chat. It changes only named fields, keeps the
  last change list on the record for the card, and refuses when the draft is settled or
  Agree is creating it.
- `agreeProposal` reloads the team, refuses nothing itself: it checks the name again,
  then runs the existing `rt.createBot` with `managers: record.leads`,
  `createdVia: 'proposal'`, the contract, shortlist, folder and the model (record's
  own, else what the first lead runs on unless that is a local agent). One create per
  draft, however often Agree is pressed. A name taken between propose and agree sets
  `conflict: 'name'` and creates nothing. `dropProposal` ends the draft.
- `src/host/channel.js` adds `proposals` to the team state, `proposal-agree` and
  `proposal-drop` to the user channel, and `isNew` to each Bot whose `createdVia` is
  `proposal` and that no Goal has given a task (design §12.3: the new Bot shows as
  new under its lead).
- `src/host/prompt.js` gives the card rules to the first Main Bot only. Another Main
  Bot keeps `create_bot`, as the old road.
- `src/client/proposal-card.js` draws the card from `roster.proposals`, never from the
  call arguments, so a revision, a conflict and the outcome show at once. The first
  layer is the seven glance rows; Details adds the first two orders and the rest of the
  job contract. Each row opens one input and posts a user line (`{label}: {value}`, or
  `{label} of "{name}": {value}` while another draft waits); Change something posts the
  user's own sentence. Agree and Forget it call `proposal-agree` / `proposal-drop` with
  the draft id.
- `src/host/constants.js` lists the two tools among the team tools and treats
  `propose_bot` as a user-UI tool, so its turn is not hidden as silent.

## Pitfalls

- A draft must always carry its three lists (`firstTasks`, `skills`, `changes`). The
  state view and Agree read them; a record without `skills` broke the whole team view
  on the bench and is now dropped at load. A new draft without skills stores `[]` and
  builds with the full catalog.
- `readSkillShortlist` checks names when the draft is submitted, not when the user
  agrees; a wrong name never reaches Agree.
- The card's Agree is also the approval for the folder the draft asks for, so Agree
  calls `createBot` directly and does not ask for the folder a second time.
- The first layer is drawn from the record, not from a merged copy of the call: a
  revision changes the same card in place and an old call keeps drawing the current
  state.
- `findProposal` tries the call id first and then the newest draft of the chat, so a
  record without a call id still draws.
- The name in a revision line is quoted because two drafts can wait in one chat;
  without quotes the newest is meant. Do not strip the quotes in the client.
- A Bot inherits its lead's model only when that model is not a local-agent route;
  those moves are the user's alone.
- Do not build `client.js` while other source changes are uncommitted; build it after
  the client sources and commit it with them.

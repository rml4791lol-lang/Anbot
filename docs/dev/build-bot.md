# Build a Bot from a sentence (#98, host half)

The user says one sentence to Anbot; Anbot submits a draft; only the user's Agree creates the Bot. This half is the host (`ds-bot/src/host/`): the proposal store, the two tools, the two user-channel actions, and the roster facts. The proposal card in the chat is the client half.

## How to run and verify

In `ds-bot/`:

```sh
sh ../scripts/setup.sh --plugin-only          # once, from the worktree root
node --import ./test/harness-resolve.mjs --import ./test/drain.mjs --test test/proposals.test.js
npm test                                     # all unit tests
node scripts/build-client.mjs --check        # client.js freshness (unchanged here)
npm run lint
```

From the worktree root, the gate:

```sh
DSH_HARNESS="$PWD/ds-bot/dev/harness" sh scripts/gate.sh
```

The smoke bench, on a checkout of the pinned DSH:

```sh
cd ds-bot
DSH_HARNESS=<path to a DSH checkout at the pinned version> CONTEXT_WINDOW=100000 CHECK_RATIO=0.45 dev/bench.sh smoke 3195 8895 reset
node dev/smoke.mjs smoke 3195
dev/bench.sh smoke 3195 8895 stop
```

The smoke steps that matter for this feature: `user makes Mentor a lead`, `one sentence makes a proposal card and creates nothing`, `agree creates Writer under Mentor, new, with its first two work orders`, `a second sentence makes another proposal card`, `a revise message changes that card and records what changed`, `drop ends the proposal and creates nothing`.

## How it is built

- `ds-bot/src/host/proposals.js` (new module, installed before `tools.js`):
  - `state.proposals[id]` holds the record; `proposeBot`/`reviseProposal`/`agreeProposal`/`dropProposal` are on `rt`; `PROPOSALS_MAX = 200` keeps the newest by `createdAt`.
  - `propose_bot`: Anbot only (`mainBotIds[0]`), own chat only. Checks the name against non-archived Bots, the lead (`lead_id` must be an existing Main Bot; Anbot itself means direct), the direct cap/category from `shared/left-column.js`, the model through `rt.resolveModel`, and skills through `readSkillShortlist`/`fitSkillShortlist`.
  - `revise_bot_proposal`: same checks on the merged record; compares before/after into `changes[{ field, from, to }]` with the card's English labels.
  - `agreeProposal`: only a `proposed` record; calls `rt.createBot` with `createdBy` Anbot, `managers: [leadId]`, `spec` = `{ domain: does, notResponsible: not, dod: done }`, `createdVia: 'proposal'`; idempotent for a second Agree; a taken name sets `conflict: 'name'` and creates nothing; then opens the two `firstTasks` through `rt.openWork` + `rt.deliver`.
- `channel.js`: `state` view gains `proposals` and each Bot's derived `isNew`; the `proposal-agree` / `proposal-drop` endpoints return the changed record. They are user-channel actions, not tools.
- `roster.js`: `createBot` refuses a lead actor (Anbot and the user channel still create); `buildBot` stores `createdVia`. The old "a lead may only name itself" managers rule is gone with it.
- `store.js`: `proposals` defaults to `{}`; `adopt` drops malformed records and keeps 200.
- `builtin-packs.js`: `propose_bot` and `revise_bot_proposal` are in `team-admin`, so non-Main Sessions do not see them.

The card finds its record by `callId === call.callId` (or `sessionId`) in `state.proposals`; the tool result also names `(proposal <id>)`. A revision replaces the record's `changes`, so the original card shows the latest revision.

## The revise message

The card's "Change something" input sends a normal user message:

```
Revise the Bot proposal (id: <proposal id>): <the user's sentence>
```

The model reads it and calls `revise_bot_proposal` with only the fields the sentence changes. The mock model parses `叫X` / `归Y管` after this marker.

## The interface

- `ds-bot/src/client/proposal-card.js`: `cells.js` lists `propose_bot` in `DRAWN`; the card finds its record in `state.proposals` by `callId`, else the newest for that session. It re-reads the record every render; `state.revision` is the only change signal.
- Rows: Name, Does, Does not, Lead, Its model, Skills, What counts as done, Runs on, First two tasks (full width). Why and Yours to decide follow, then the changes line, the edit form and Agree / Change something / Forget it. `revisionMessage(id, text)` is the fixed user message; Agree and Forget it use `proposal-agree` / `proposal-drop`.
- `sidebar.js` draws the text tag from `bot.isNew`; it disappears when a Goal task arrives.
- Both fill-in-the-form entries are gone (settings Team page and the New chat pane), and so are the palette "Create Bot" command and the Overview tile. `create-bot.js` and its UI test are deleted; the `create-bot` user-channel endpoint stays.
- Tests: `proposal-card.test.js`, the `propose_bot` case in `tool-cells.test.js`, `sidebar-pyramid.test.js`, and the settings assertions in `settings-redesign.test.js`.
- To see it, run the desktop app on throwaway `ANBOT_HOME` / `ANBOT_SHELL_DATA` with the mock on 8862. A fresh profile bootstraps Chief; the bench renamed it Anbot and created Mentor through the user channel (`create-bot`, then `set-main`) because the form entry is gone, then drove every card action in the UI. Pictures: `docs/design/screenshots/build-bot/`.

### Interface pitfalls

- `client.js` is generated: rebuild in `ds-bot/` and sync `app/node_modules/ds-bot` before every look at the app.
- The mock's proposal trigger is `新建/创建/建 … bot`; `做一个 … Bot` falls through to a plain reply. Its proposal carries no model or Skills, so those rows show the dash (the unit tests cover them with a full record).
- The account menu opens from `.bt-account-seat`, not `.bt-account`; its theme choices read `深色/浅色` in Chinese and `Dark theme/Light theme` in English. The mock's proposal text stays Chinese in the English interface.

## Pitfalls

- `firstTasks` are hand-off work orders, not Goal tasks. `isNew` stays true after Agree until a Goal assigns the Bot a task; the smoke checks exactly that.
- A second Agree returns the created record; do not create again. A name taken between propose and Agree is `conflict: 'name'`, not a failed create.
- `lead_id` may be Anbot's id only for a direct Bot; then `category` must be `research` or `thinking` and the direct cap applies. A new lead cannot share the draft.
- The `engine: 'local'` draft must put the choice in `ask`; Agree is the user's approval for it and for the one folder in `ask`.
- New tool text lengthens Main Bot prompts and can move part boundaries in Chief's chat. Two smoke steps are boundary-sensitive: the background-task fork now accepts a switched part's handoff note (`inherited >= 3`), and the peer-handoff step reads the foreground after the busy turn started. The in-place condense step runs in Writer's chat, which does not see the Main-only tools; re-measure its `19k` size if these tools become visible to more roles.
- The mock checks its roster rule before its think rule. A fresh part carries the workspace instructions, whose "team" mention made the smoke's `想想` turn call `list_bots` instead of answering; the explicit think command is now checked first.
- The bench's login line carries a token; never paste it into a report.

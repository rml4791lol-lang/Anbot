# Lead capability

A lead (`负责人`) is a Main Bot other than Anbot (`state.mainBotIds[1..]`). #112 gives
it a readable skill, its own Goal writer, and an acceptance read from facts. Any Main
Bot changes who is a lead with `set_main_bot` (through the roster's `setMain`, the one
place `mainBotIds` changes); no result or grade promotes a professional Bot, and a Main
Bot cannot demote itself.

## Run it
```sh
cd ds-bot && npm run build
cd .. && DSH_HARNESS="$PWD/ds-bot/dev/harness" sh scripts/gate.sh
```
Host change: run the smoke bench (below). The unit tests that cover this piece are
`test/lead-capability.test.js`.

## How it is built
- **Skill.** `src/host/skills/anbot-leading/SKILL.md` is a bundled skill: six steps
  (take the goal, split, assign, watch, review, report), what each leaves behind, and
  the boundaries. `lead-skills.js` registers a provider that lists it only for a
  lead's Agent scope (`rt.isLead(rt.selfOf(session))`), so other Bots never see it.
  `ensureLeadSkill` puts `{ name: 'anbot-leading', purpose }` into a shortlist a lead
  already has (migration on load, `setMain`, `createBot main`, `updateBot`), and takes
  it out on demotion. A lead without a shortlist is given none: the provider already
  shows the skill there, and a shortlist hides every profile skill it does not name. A
  lead's shortlist mask exempts the name; a professional Bot's provider answer is
  already empty.
- **Own Goal.** `lead-goal.js` adds `lead_goal`, served only in a lead's own chat
  (`hiddenTeamToolsFor` hides it for professional Bots, group sessions and background
  tasks). It runs the `goals.js` engine against a target whose `goal` is the lead's
  roster entry (`bot.goal`), with the same rules and actions as `group_goal`: draft,
  start, revise, task, pass (evidence required), rework, complete, pause, resume,
  stop. One Goal at a time: a terminal Goal moves to `bot.pastGoals` before the next
  draft/start. `show` records a `watch` event when the lead has dispatched a work
  order.
- **Assignment.** `goalTaskBinding` now checks a lead's own Goal first when a
  delegation starts in its own chat, so `delegate_work` attaches the work to the
  current stage's task for that Bot (`goal:<goal>:<stage>:<task>`), the same identity
  group work uses.
- **Acceptance.** `lead-acceptance.js` derives six items from records, never a flag:
  `takeGoal` (own Goal exists, or an administered group's Goal started), `split`
  (>=2 stages and every stage has a task), `assign` (a task belongs to a professional
  Bot or a work order went to one), `watch` (a watch/task/pass/rework event after the
  dispatch), `review` (a passed stage with non-empty evidence, or a verified work),
  `report` (a work order from the lead to Anbot after the review). `accepted` is true
  when all six have evidence. Past Goals and early stages still count.
- **Reads.** `rt.leadAcceptanceOf(botId)` returns `{ botId, lead, accepted, missing,
  items }`; each item is `{ met, evidence }`. The `lead-acceptance` endpoint is in
  `READS`; every roster Bot carries `leadAccepted` (false for professional Bots).

## Verify
- `test/lead-capability.test.js`: the six items with and without each fact; a
  professional Bot is not a lead and no result promotes it; the skill is a lead's from
  the provider, and a lead without a shortlist is not given one; `lead_goal`
  visibility; the write rules; completion with a verified typed check; the roster
  boolean and the read endpoint.
- Smoke: `cd ds-bot && DSH_HARNESS=<checkout> CONTEXT_WINDOW=100000 CHECK_RATIO=0.45
  dev/bench.sh smoke 3185 8885 reset && node dev/smoke.mjs smoke 3185`. The last nine
  steps create Lead, make it a Main Bot, give it Scout, check that Lead sees the
  leading skill and Scout does not (`查能力 anbot-leading`), run the six messages
  (`负责人六步 1`..`6`), then assert the six facts, `leadAccepted` and that no
  professional Bot joined `mainBotIds`.

## Pitfalls met
- **A Bot's `inRoom` is not the session it speaks from.** A lead is a member of its
  group, so `scopeOf(id).inRoom` is true in its own chat too. Hiding `lead_goal` uses
  `rt.groupOwners.has(id)` and `rt.taskOwners.has(id)`, not `inRoom`.
- **The skill provider must filter by scope, not by shortlist alone.** A Bot without a
  shortlist sees every profile skill; the provider's `list({ scope })` is the gate.
  Do not add a mask entry for Bots that never had the skill: capability tests count
  the registrations per Agent.
- **Never make a shortlist for the skill alone.** The first version gave every lead
  without one a list that held only `anbot-leading`. A shortlist hides every profile
  skill it does not name, so each lead lost all its other skills. The unit tests did
  not see it because they read the stored list, not what a Session is offered; the
  smoke now asks the Bot what it sees. A list that first version left behind (only
  `anbot-leading`) is not migrated, because no released build wrote one: such a lead
  hides its other skills until the user switches them on again on its settings page.
- **`complete` needs typed checks.** With no checks, `verifyStage` is manual and
  `completeGoal` refuses; pass a stage manually, but a goal with typed checks needs
  executed evidence on the task. The test seeds a command check and matching evidence.
- **A `show` is a read that leaves a fact.** Watching is proven by a `watch` event
  written on show after a dispatch; a `task`/`pass`/`rework` event after it counts too.
- **Report is a tracked work.** A silent note or a chat line is not durable here; the
  report fact is a work order from the lead to the first Main Bot.
- **Test fixtures need real work records.** `works` entries need `open: []` (and
  `results: []`) or `state`/activity reads throw; `closedWorks` is scanned too.
- **The closed work record keeps `goalTask`.** A work usually closes before a smoke
  step's settle; `closedWorks` keeps the goal task link so the step and ticket stay
  traceable after it closes.

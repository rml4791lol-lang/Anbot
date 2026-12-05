# Advisor

The advisor is one configuration layer on a Bot: another model or Bot reads the evidence
the Bot left in a session and returns a fixed-format opinion. It is not a new Bot type,
and it does not add an agent runtime. Issue #111; ADR-033.
## Run and check

```sh
cd ds-bot
npm test                               # includes test/advisor.test.js
node scripts/build-client.mjs --check
npm run lint
# from the worktree root:
DSH_HARNESS="$PWD/ds-bot/dev/harness" sh scripts/gate.sh
```

The smoke test has its own advisor block at the end: it turns the advisor on for the Chief
Bot with a model target, sends one turn, checks that one opinion was recorded in the
session and that the star-map marker is there, then lowers `tokensPerDay` to the used
amount and checks that the next turn asks no advisor. Run it as `AGENTS.md` says.

## How it is built

- `src/host/advisor-config.js` — the cleaned record (`bot.advisor`), its defaults, the
  effective target (saved target, else `managers[0]`), and the UTC day key.
- `src/host/advisor.js` — the host module: five notices, the review, delivery, usage, the
  opinion record, and the `advisor_adopt` tool. It installs before `tools.js`, so the
  adoption tool never lands after `read_browser`.
- `src/host/advisor-prompt.js` — the English system prompt; it asks for one JSON object
  with `items[]` (`must` / `suggest` / `optional`, each with a reason).
- `src/shared/star-model.js` and `star-trace.js` — the digest moved out of the client so
  the host reads exactly the text the star-map page shows. `src/shared/star-zh.js` holds
  the words; a test keeps them equal to the client dictionary.

### One-off model call (#113 also looks for this)

A model target is one documented `ctx.llm.stream()` call outside the agent loop, through
`assembleLlmStream(ctx, options)` in `src/host/models.js` (the same helper `btw.js` and
`memory.js` use). Options: provider, model, system, messages, maxTokens, signal,
`purpose: 'advisor'`, optional sessionId. No new session, no new runtime.

### A Bot target

The prompt goes through `rt.deliver({ fromId, toId, role: 'request', exchangeId })`, the
normal Bot-to-Bot path, and the review waits for `rt.deliveredReplyOf(advisorId, subjectId,
exchangeId)` with a timeout. Its tokens are read from the advisor's own reply turn.

## Delivery and limits

- `show` only records the opinion part; `send` also `agent.inject()`s a sourced user
  message into the subject's next step; `block` cancels the current turn through
  `agent.cancel(cause, { keepInbox: true })` when an item is `must`.
- `turnEnd` runs in `agent/turn-stopping`; `failure` covers `agent/error`, a work entering
  needs-review or stalling, and an approval left open too long; `plan`/`stage` fire from
  the goal tool; `manual` is `advisor-review`.
- `perTurn` counts only turn-end reviews of one turn. `tokensPerDay` counts every review's
  real usage, is stored per Bot per UTC day, and stops the next review as `quota`.

## Opinion part and adoption

The reviewed session gets `plugin:ds-bot/advisor-opinion` with `data.kind:
'advisor-opinion'`; that `kind` is the star-map marker. The advised Bot can call
`advisor_adopt { opinionId, itemIndexes }`; the state index and an
`plugin:ds-bot/advisor-adopted` record keep what was adopted.

## Pitfalls met

- A plugin record must be appended with `appendPluginRecord` from `@deepseek-ai/dsh-session`,
  not with a plain `session.append()` of an unknown type: the record has to be `ignorable`
  and survive resume/fork. Unit tests inject `rt.appendAdvisorRecord` because a fake
  session cannot use the private append path; the smoke test exercises the real one.
- `appendPluginRecord` refuses a session that is not entered/announced. Catch it: the
  state index still records the opinion, and the turn must not fail for a missing part.
- The advisor note itself is a user-role message with source `ds-bot-advisor`; filter it
  out before building a later digest, or the advisor reviews its own advice.
- The `advisor_adopt` description adds text to the prompt of an advised Bot only. It is
  hidden for other Bots, so the smoke test's in-place compaction calibration does not
  move; if that changes, re-measure it as `dev/smoke.mjs` says.
- `agent.cancel` must run after the opinion is recorded, or the aborted turn can end
  before the part reaches the log.

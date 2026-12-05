# Smoke test: the chat during a workflow run

`ds-bot/dev/smoke.mjs` drives the team through `POST /api/bot` on a mock bench and checks
the saved state and the mock model's log after every step. This note covers the step
`the user stops a running workflow ...` and the flake where the chat seemed not to answer
in 15 seconds while the long workflow was still going.

## Run it

```sh
cd ds-bot
DSH_HARNESS=<a dsh checkout at the pinned version> CONTEXT_WINDOW=100000 CHECK_RATIO=0.45 \
  dev/bench.sh smoke <web-port> <mock-port> reset
node dev/smoke.mjs smoke <web-port>
dev/bench.sh smoke <web-port> <mock-port> stop
```

The bench prints the web URL with a token; do not copy it into a report. Data stays in
`.dsh-test-smoke/` in this checkout; never point the bench at a real `DSH_HOME`.

## What the step waits for

1. `跑长工作流` starts the `smoke-long` run (thirty sequential children) behind an
   approval. Wait until the run reports at least three started members.
2. `想想` goes to Chief's own chat. The step now waits for the mock's log entry whose
   `session` is Chief's chat Session and whose `last` contains `想想`. The mock writes
   that entry when the request arrives, before it answers, so this measures when the
   chat's own turn reached the model, not what the model said.
3. At that moment the run must still be `running`. The step then sends `慢慢说`, stops
   the chat turn, and later requires the run to have started two more members and to
   still hold what finished.

## Why it used to fail under load

Two defects in the check, no host or model delay:

- The old wait matched any mock reply whose text started with `想了一下`. Workflow
  children answer with that too: their prompt carries the workspace instructions, and
  the mock's `想想|思考|think` rule matched the word "thinking" inside the repository's
  `AGENTS.md`. The step could pass on child noise without the chat answering.
- The old check required `during.agents > running.agents` at the instant the wait ended.
  Measured on a passing run: Chief's `想想` turn began, its model request reached the mock
  22 ms later, and the next workflow child started 116 ms after that request. When the
  first poll saw the chat request before that child registered, the check failed even
  though the chat had answered; a 200 ms poll landed past it and passed. Under load the
  child gap widens and the prompt acknowledgement slows, so the poll lands inside the
  window much more often. That is the reported intermittency.

A run that only checks the reply text cannot tell these apart. The mock's think trigger
is now anchored to the start of the message, and the step keys on the Session, so a
child call can never stand in for the chat. The mock itself answers every request on its
own timer and keeps no queue, so a late answer there would point elsewhere.

## Diagnose a failure

- `.dsh-test-smoke/mock.jsonl`: one line per model request, with `t` (request arrival),
  `session` (DSH session header), `last` (prompt tail), `out` (scripted reply). A child
  call names its own Session; Chief's chat carries `session-a…` equal to the `sessionId`
  in `bot/state.json`.
- `.dsh-test-smoke/sessions/<cwd>/<sessionId>/session.v4.jsonl.zstd`: zstd-compressed
  session log. `user/message`, `turn/start` and `turn/end` times tell whether the turn
  started; `tool-workflow/agent-start` times give the run's member start times.
- Compare the mock request time with the chat Session's `turn/start`: a gap of seconds
  there would mean the chat turn was queued behind something in the host or DSH. A
  short gap with a late mock entry would point at the model request path instead.

## Pitfalls

- A run needs a freshly reset bench; the context-line steps are calibrated to the
  prompt size, so changing Bot-visible text moves the long-reply sizes.
- Leave the bench's ports free for others; use one pair per concurrent bench and stop it.
- Child prompts include the repository's `AGENTS.md`, so any mock trigger that matches
  a common English word can fire on workflow children as well.

# Tickets and the six-state report (#81)

The host side of the superagent base: a delegation is a ticket with four fields, the
receiver's state is read as one of six report states, delegated work goes only into
folders the user trusts, and a professional Bot never talks with the user. No new
page: the existing task views carry the new `report` field and the evidence beside it.

## Run and verify

```sh
cd ds-bot
DSH_HARNESS="$PWD/dev/harness" node --import ./test/harness-resolve.mjs \
  --import ./test/drain.mjs --test --test-timeout=120000 \
  test/ticket-fields.test.js test/work-report.test.js test/ticket-report-host.test.js \
  test/trusted-folders.test.js test/professional-no-user.test.js \
  test/lead-execution.test.js
```

The whole suite and the smoke bench also cover this: `lead step 3: assigns the task
with a work order` and `a work declaring expected skills records the miss` hand a
ticket down on the real bench, and the bench run in the PR description walks
`delegate_work` → an executed command → `ready` → the lead's acceptance.

## Ticket fields

`delegate_work` takes `acceptance`, `evidence_required`, `scope` and `budget`
beside `goal` and `checks` (`ds-bot/src/host/tools.js`). They are stored on the work
record by `openWork` and by `setWorkAcceptance` when a later request joins an unread
one (`ds-bot/src/features/dispatch/host/handoffs.js`). Only a field that was given is stored; an empty
or blank field is absent, never an empty string. Limits: acceptance 2000, evidence
2000, scope 2000, budget 1000 characters; a value past its limit is refused with
nothing sent, not cut down.

The receiver reads a field only when it was given, each in its own block after the
goal: `[Acceptance]`, `[Evidence required]`, `[Scope]`, `[Budget]`. Any ticket field,
acceptance included, needs `deliver_to: "me"`; a reply meant directly for the user
has no work record to carry it. Work in a group keeps its checks and fields on
`group_goal`: a task entry there takes `evidence_required`, `scope` and `budget` at
the same limits and shows them in the admin's ledger and the member's own prompt.

`evidenceRequired` is enforced, not only recorded: a ticket that asks for evidence
in words, without a typed check, is sent back as rework when the reply leaves no
executed evidence, the same as a failed typed check and with the same two reworks.
`budget` is recorded only; nothing stops when it is reached yet (the workflow budget
is #74).

## The six-state report

`reportOf(work)` in `ds-bot/src/features/tasks/host/work-report.js` derives one of
`progress` / `waiting` / `ready` / `blocked` / `failed` / `dropped` from the facts
the host already keeps. It is not a second store: an open work is read for every
view, and a closed work keeps the report it closed with in `closedWorks[id].report`.
`rt.workReportOf(idOrRef)` resolves both an open work and a #W… ref.

The old states map like this; a record written before reports existed reads the same
way:

| Old fact | Report |
|---|---|
| `state: open` | `progress`, with the latest checkpoint summary |
| `state: need_input` | `waiting`, with the question |
| `state: paused` | `waiting`, with the pause reason |
| `verification.state: verified` | `ready`, with the evidence ids; without executed evidence it is `waiting` and says why |
| `attempt.status: failed` | `failed`, with the failure message |
| `attempt.status: stalled`, `verification.state: needs-review`, a `needs-review` recovery | `blocked`, with the reason |
| `closedWorks` `status: closed` | `ready`, `manual: true` or `verified: true` |
| `closedWorks` `status: cancelled` | `dropped`, with who and why |
| a close with `failed`, `stopped`, `abandoned` | `failed`, `dropped`, `dropped` |

`ready` needs executed evidence of the current attempt: a record with
`state: executed` or `kind: verified`. A Bot's own words are `reported` and are no
evidence. A ticket that asked for no evidence can close as `ready` with
`manual: true`; a ticket that asked for some cannot.

Views: `taskViewOf` (`ds-bot/src/features/tasks/host/bot-tasks.js`) adds `report` to a background
task; `routesOf` / `tasksOf` (`ds-bot/src/features/star-map/host/routes.js`) add it to a Goal task's
node; `taskPage` (`ds-bot/src/features/checkpoints/host/parts.js`) adds the report and the attempt's
evidence rows. A task with no ticket has no `report` field. The client's wording
does not change: the design has no ticket page in this package.

## Trusted folders

The record is `<Anbot data folder>/projects.json`
(`ds-bot/src/features/files/host/trusted-folders.js`), never a file inside a project:

```json
{ "version": 1, "migratedAt": 123,
  "projects": [{ "id": "p…", "name": "…",
    "folders": [{ "path": "/abs/…", "trust": "trusted", "at": 123, "by": "user" }] }] }
```

Trust comes from the user: approving a folder a Bot asked to work in
(`folders.js`), or setting a Bot's or a group's folder in the settings (`channel.js`
`create-bot` / `update-bot` / `update-room`). The team workspace and anything inside
it are trusted without a record. Paths are kept as the disk names them, so a link
and the folder it points to are one. A team from before this record has the folders
its roster names entered once, `by: "migration"`, so its work goes on; a folder that
reaches the roster later without the user stays untrusted.

`delegate_work` refuses, before anything is sent, when the receiving Bot's working
folder or extra folder (or the group's folder) is not trusted. It names the folder
and asks the Bot to have the user approve it. The gate does not block ordinary file
reads; that is the file policy's job.

## A Main Bot works directly

Anbot is the person's only entry (D-039). Anbot hands the work to the 负责人 for
that domain and tells the user only the result. A 负责人 takes the work from Anbot,
plans it, does the small part itself, `delegate_work`s the specialist part to a
professional Bot, accepts the result, and reports back to Anbot. The user may speak to
a 负责人 directly, but that is the exception: by default a 负责人 is not driven by the
user.

A Main Bot does the small work itself and keeps the tools that do it; specialist work
still goes to the Bot for that domain (D-237, D-238). #278 built the switch, and
`anbot:lead-executes` is on by default. The host holds the line in
`ds-bot/src/features/lead/host/lead-execution.js`: switched off for a Main Bot or for
the whole team, the model is offered only coordination tools, and the guard refuses
any other call, including on a background task or an older part. Either way DSH's own
question tool and the goal tools stay closed to a Main Bot: they are out of its tool
list, and the guard refuses a call that names one. A professional Bot keeps the shell,
files, browser and its own background tasks, and still cannot talk to the user.

A local-agent CLI keeps tools of its own. A Main Bot that works directly, on by
default, gets what a professional Bot gets. Its Claude process is pre-approved for the
read-only checkers (`md5`, `md5sum`, `shasum`, `stat`, `wc`, `ffprobe`, `ffmpeg -i` and
the team's gate scripts). Any other CLI action follows the Bot's permission preset,
asks the user where the preset does not decide, and is refused where it cannot ask.
While a Main Bot only coordinates, its Claude process is not pre-approved for the
read-only shell, and a CLI action that asks permission is refused. A CLI read that
never asks is still that CLI's own tool.

## A professional Bot never talks with the user

Three host guarantees (`ds-bot/src/features/ownership/host/professional-bot.js`), none carried by a
prompt:

1. Its Sessions are offered no `ask_user`; the guard and the tool itself refuse a
   call that reaches one anyway.
2. `delegate_work` with `deliver_to: "user"` (or `reply_to: "user"`) is refused when
   the target is a professional Bot; only a Main Bot can answer the user directly.
3. The user channel refuses a professional Bot's own chat, an earlier part, a
   background task Session, a stale question or view card, and a member Session
   inside a group. It says which Main Bot to talk to instead. A group's own chat
   stays open even when its admin is a professional Bot: the round calls the Main
   Bots, not the admin. In a group round a user's line calls Main Bots only.

## Pitfalls

- `reportOf` reads the *facts*; do not add a `report` write on every state change. A
  close stores its report once, in `closeWork` / `dropWork`.
- Evidence is scoped to `work.attempt.id`; a rework's new attempt does not inherit
  the previous attempt's evidence. An old work without an attempt has no scope.
- `closeReportOf` receives `failed`, `stopped`, `reason` and `abandoned` as close
  extras. `closeWork` strips these from the stored record: they shape the report, not
  the work.
- A rework of an evidence shortage needs a human-readable reason in the rework card:
  it names `work.evidenceRequired`, otherwise the worker cannot know what to leave.
- `trusted-folders.js` runs before the roster reads; `hasLoaded` gates the one-time
  migration. A read-only host (`readOnly()`) never writes the record.
- The group test seed has to set `room.sessionId` when it wants to model a real
  group whose admin is a professional Bot; otherwise `sessionOfRoom` falls back to
  `room.id`.
- Tests use `startTicketHost` (`test/ticket-host.mjs`): a real runtime over a
  temporary home, fake Agents, and the test itself ending the turns. Never point it
  at a real DSH home.

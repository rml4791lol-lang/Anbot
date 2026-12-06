# Scheduled workflows (#72): how to run them, and what they are made of
A scheduled task can be bound to a saved workflow in Settings. When DSH delivers the
reminder, the host starts it before any model step with no confirmation card; the run's
completion notice comes back to the Bot's chat as usual.
## Run it

```sh
sh scripts/setup.sh --plugin-only          # from the worktree root, once
cd ds-bot
DSH_HARNESS="$PWD/dev/harness" npm test
node scripts/build-client.mjs --check
DSH_HARNESS="$PWD/dev/harness" npm run lint
```

The bench uses the mock model and its own data in `.dsh-test-<name>/`; run:

```sh
cd ds-bot
DSH_HARNESS=/path/to/deepseek-harness CONTEXT_WINDOW=100000 CHECK_RATIO=0.45 dev/bench.sh smoke 3193 8893 reset
node dev/smoke.mjs smoke 3193
dev/bench.sh smoke 3193 8893 stop
```

The bench prints a login URL with a token; never paste it into a report or a commit.
## How it is built

- **Binding** (`src/host/schedules.js`): `state.scheduleWorkflows[taskId]` keeps the
  resolved definition (`definitionId`, `source`, `preset?`, `hash`), the Bot, and the
  input (`workflow: { name, args }`). Only `schedule-create` from the settings form writes
  one; the DSH `schedule_create` tool a Bot uses has no such field.
- **Create** resolves the definition and runs `prepareArgs` before creating the task;
  a bad or missing parameter refuses it with no DSH row left. A workflow on a group chat
  is refused: groups never start workflows. So is one on an archived Bot: an archived
  Bot takes no new work.
- **Trigger** (`agent/pre-step`): DSH delivers a due reminder as a user message with
  source `schedule`, into the first step of a turn of its own; this listener finds the task
  ids in the framing, starts every bound task through `workflowScheduleStart` (the same
  `workflow` tool path as "run again"), and removes the reminder from the step. When every
  claimed message was spent here, no model call is needed: the first step of a turn gets
  `reject`. DSH's `[SCHEDULE CHANGE]` notices for bound tasks are consumed the same way;
  they are the schedule messages a running turn can meet, injected into a later step. A
  later step is only emptied, never rejected: DSH ends the turn when its last step had
  already ended it, and runs one more step in a turn that is still open (tool results on
  their way).
- **Checks at trigger**: the definition must exist; a project or global file whose hash
  changed does not start; a product recipe that changed starts with the current file and
  leaves a `[Scheduled workflow note]` before the run; args are checked against the
  current declaration. A failure leaves a reminder turn that tells the Bot why, not a
  start. An archived Bot is the exception: the host writes the reason into the chat once
  and spends the reminder, so the Bot is neither woken nor told again at every tick.
- **Guards** (`tools/pre-execute`): in a turn a reminder opened, model calls to `workflow`,
  `workflow_run` and (when it exists) `workflow_resume` are denied. The host's own start
  passes by its pre-approved call id. A Session whose turn is not known to the plugin is
  never denied, and a turn that met only a change notice is not the reminder's, whether the
  notice came at a later step or with the user's first message. A bound task refuses `schedule_edit` from a Bot; `schedule_view` and `schedule_list`
  stay readable.
- **Pruning** (`schedule/changed`): a task the service deleted or ended loses its binding
  on the next change event, and the map is saved.
- **Client** (`src/client/schedules.js`): the form lists the target Bot's definitions
  (all three scopes), renders declared parameters as inputs, and sends `{ name, id,
  source, preset?, args }`; the list row shows `Workflow: <name> · Parameters: ...`.
  Only existing settings rows, inputs and hints are used.

## Verify

- `test/workflow-schedule.test.js`: binding saved and shown; invalid/group refusal;
  Bot-made task is an ordinary reminder; direct start record (`by: user`, hash, args, no
  model step); project/global changed or missing does not start and leaves a notice;
  product change starts with the new hash and a note; all three tools refused in the
  reminder turn while a host start passes, and an ordinary start outside it reaches its
  card; a notice injected at a later step of the user’s turn is spent without a model call
  and the turn stays the user’s, and so does one claimed with the user’s first message; a bound task of an archived Bot starts nothing, leaves one
  note for any number of firings, and no new binding is taken; bound task cannot be
  edited; deleted/ended tasks lose the binding; the task list carries the workflow and
  input.
- `test/schedule-workflow-client.test.js`: the list line and the form's definition
  picker, parameter defaults and submitted binding.
- The smoke's last two steps run a bound task and a Bot-made reminder on the real DSH bench.

## Pitfalls

- The reminder can share its step with a `[SCHEDULE CHANGE]` notice for the same task
  (DSH injects one on create). The notice must be consumed for a bound task, or the model
  runs a step anyway.
- `agent/pre-step` sees the claimed messages before runtime-context listeners append
  theirs; decide `reject` from the claimed batch, not the decision list.
- **A `reject` marks the whole turn blocked, at any step** (DSH's agent loop). A change
  notice that DSH injects at a later step of the user's turn must not be rejected: Anbot's
  turn-end handlers read `blocked` as work that is not finished. The listener reads the
  step from the `agent/pre-step` payload, DSH's own count, so it holds also for a turn the
  plugin did not watch from its start; it does not track `step/start`, which a plugin
  loaded mid-turn never saw. There it returns an empty step.
- **The guard's test must keep the turn open.** The first fixture closed the turn before
  the gate was asked, so the refusal came from "turn unknown" and would have passed with
  the turn tracking removed. The guard now denies only a turn it can place as the
  reminder's, and the fixture has `ended: false`.
- The workflow tool requires `run_in_background: true` even for a host start; the approved
  call id only skips the approval card.
- DSH 0.2.2 task ids are Host-wide. The binding is keyed by that id and the Bot id is
  stored beside it, because a project definition resolves from the Bot's folder.
- A one-time task ends with its delivery; `schedule/changed` arrives after the commit, so
  pruning can lag the run by one event.
- The smoke's scheduled step waits for a real timer; a loaded machine can start it late.
- **The smoke's scheduled step reads the Bot's report after everything is quiet.** The report
  of the finished run is a turn of its own, which starts after the run's record is closed. A
  step that read the model calls as soon as that record was could miss it: one run ended and
  the report came 48 ms later. The step takes the calls as every other step does, after
  `settle()`.

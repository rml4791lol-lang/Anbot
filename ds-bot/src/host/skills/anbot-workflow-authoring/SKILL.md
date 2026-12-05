---
name: anbot-workflow-authoring
description: Write or revise an Anbot workflow script or saved workflow definition: choose the shape, divide work across subagents, type results, verify findings, and report the delivery.
---
# Authoring Anbot workflows

Load this skill before writing a workflow script or a saved `.wf.js` definition. It is the full method behind the short `bot-workflow` prompt segment and the `workflow_run` contract.

## 1. Calling: when a workflow is the right tool

Use a workflow only when the user names it as the means — "workflow", "工作流", `/workflow`, or a request that clearly asks for many agents working together. A task that arrives without that request belongs to you, a plain subagent call, or another Bot.

- **One or two delegations** — a lookup, a single review, a draft — use `delegate_work` or a subagent. The workflow overhead buys nothing there.
- **The work is broad and divisible** — every file in a change, several research angles, a migration over many places — a workflow fits: one subagent per unit, a defined stage order, one report at the end.
- **Nothing in a saved definition fits** — start a temporary script with `workflow`. If the result should be reusable, tell the user and write a definition file (see §7).
- **Something mounted fits** — call `workflow_list` first, match the task against a definition's `whenToUse` and parameter descriptions, then call `workflow_run({ name, args })`. Never guess a name or an argument. The user confirms every start.
- Do not start a workflow for routine work, and do not run one where the user did not ask because it merely looks parallel.

A definition is a `.wf.js` file: a `/* anbot-workflow` header with `name`, `description`, optional `whenToUse`, optional `phases`, and `params` (each with `type`, optional `default`, `required`, `description`), followed by the script body. Product recipes ship read-only. A project definition lives under the working folder's `.anbot/workflows/`; a global one under the Anbot home. The user mounts a definition on a Bot; conversation cannot mount it.

## 2. Division: who does which part

Every `agent()` call is a fresh session. Decide, per unit of work, whether it gets its own subagent or shares one with other units.

- **One subagent, one job.** A subagent gets one deliverable and one standard for judging it. Two unrelated tasks in one prompt produce two half-finished answers.
- **Independent units run in parallel.** Give each item its own agent and start them together with `parallel` (or per item with `pipeline`); do not await one before starting the next.
- **Shared context is for consistency, not speed.** One agent asked about several items in sequence keeps its scale consistent but serializes; use it only when the verdicts must agree with each other.
- **A name is an identity.** Names must be unique inside a run; a fixed name inside a fan-out collides. Name per item, or stay anonymous.
- **Write the persona for judgement.** Say what role the subagent holds, what evidence it must cite, and what it must not do. Leave the harness's own rules alone.
- **Model changes belong to the user.** Pass `provider`/`model` only when the user named a model; never move a subagent to another provider on your own.
- **Bound every loop.** A round cap and feedback carried into the next round; reuse the same agents across rounds, and put a fresh reader at the end.
- **No nesting.** A subagent cannot start another workflow. Model a large sub-task as more subagents in this script.

## 3. Results: what each subagent hands back

A result crosses a boundary and becomes input for the next stage, so its shape is part of the design.

- **Type only where the script branches.** Pass `schema` when a later step reads a field; leave plain text when you only quote it.
- **Describe each field where it is declared.** The field description is the instruction the subagent actually reads; without it, the meaning is guessed.
- **Keep results narrow.** Pass paths, identifiers and short verdicts, not whole files; a subagent can read the file itself.
- **Handle absence explicitly.** An `agent()` that fails resolves to `null` (a stage that throws drops its item); say in the report when a unit has no result, and never turn a missing result into an empty success.
- **Record what a claim rests on.** A finding carries the location or command that showed it, plus whether it is verified or only suspected.

## 4. Information: bring the task in, do not make subagents guess

- **`args` is the only input channel of a run.** Put the question, the paths, the base revision and the rules into `args`, declared in `params`; a required value is checked before the run starts.
- **The script itself has no filesystem or network.** It can compute, branch, and call subagents; it cannot open a file. Pass paths, let a subagent read.
- **Use the read-only views when the engine offers them.** `files.*`, `git.*` and `world.run` belong to newer Anbot engines; on a base engine, gather the same facts through subagents and keep their answers in the script.
- **Give every stage the evidence it needs.** A reviewer that cannot read the changed code judges only coherence; tell it which files to open and not to edit them.
- **Do not re-ask for what the run already has.** Pass prior results forward in `args` or interpolate them, and let the subagent ask only for what is missing.

## 5. Flow: pipeline by default, join only where needed

- **Stages run as a pipeline.** Each item moves to its next stage when it is ready; use `pipeline(items, stage1, stage2)` for a one-to-one chain, `parallel` for a fan-out, and `Promise.all`-style joins only when the next step needs every item together.
- **A join is a barrier.** Deduplication, ranking and the final report are legitimate barriers; a reviewer stage followed by a confirmer stage is not — chain them per item.
- **Mark every stage with a phase.** `phase("...")` names what the stage accomplishes, in the user's language, and one marker per stage sits where the `agent()` or `log()` calls live. Do not stamp inside a fan-out callback.
- **Put the strongest check at the end.** Verify with the strongest machine check the task implies before returning, even when a faster check already passed.
- **Fresh eyes on every plan or draft.** The author cannot see its own gaps; a new subagent that has seen nothing else can. Ask what would break it, not whether it is good.
- **One mechanism per deliverable.** A plan gets a reviewer that reads the code; a finding gets a confirmer; prose gets one reader. Two checks of the same kind are waste.

## 6. Report: verify first, then write

- **Verify what the user will act on as fact.** A bug they will fix, a number they will quote, a security claim: have an independent subagent reproduce it from the evidence, or run a deterministic check. A finding that cannot be confirmed stays in the report labelled as unconfirmed.
- **Return one object with four fields.** `conclusion` answers the request in two or three sentences; `findings` lists each finding with its location, evidence, status and severity; `verified` names the checks that actually decided the result; `notCovered` says what was not looked at and why.
- **Write for the user.** Phase names, subagent labels, log lines and the report follow the user's language and describe the work, not the machinery.
- **Narrate at milestones.** `log()` once after a fan-out is sized and once per round; no line per step.
- **Keep failed work visible.** A run that fails on its last task should still report what finished; do not accumulate an array and lose it.

## 7. Delivery: what the user keeps

- **The return value is the handoff.** It is read by the Bot and retold; keep it compact, with the full evidence paths where the user can open them.
- **Publish the deliverable when the engine has artifacts.** An `artifact.*` API marks what the user opens; one main artifact per run, the rest only when they are different things a person opens. On the base engine, return the deliverable in the final object and name the files on disk.
- **Trace what outlives the run.** A file written for a later run or a ledger line names the run that produced it; ask text and file paths stay free of pass-through constants.
- **A saved workflow is written as a file.** When the user wants this run repeatable, write the header and script as a `.wf.js` file in the working folder's `.anbot/workflows/` and tell them to mount it on the Bot.

## 8. Anti-patterns

| What you wrote | What it costs |
|---|---|
| A workflow started for work the user never called one | The confirmation card, the subagents, the delay, for a task one reply could finish |
| A workflow for one or two delegations | Overhead with no added coverage |
| A fixed subagent name inside a fan-out | A duplicate identity and a failed run |
| A subagent hoisted out of a fan-out | The fan-out becomes a queue |
| A whole file interpolated into an ask | Tokens spent on what the subagent could read itself |
| An unbounded loop | The run dies on a cap instead of finishing |
| A reviewer asked "is this good?" | It approves; ask what would break it |
| A plan reviewed by its author's next prompt | The same blind spots; use a fresh reader |
| Findings returned only at the end | One failure loses every earlier result |
| A check that exists and was skipped, written into `notCovered` | Verified and skipped become the same word |
| A subagent asked whether tests pass | A claim that can be faked; run the command as a check when one decides it |
| A pass-through constant quoted in an ask | Amending it invalidates every later cache hit |
| Phase names and labels written for the graph | The user reads a machine's vocabulary |
| A bare array or a prose dump returned | The handoff has no shape and the user keeps nothing |

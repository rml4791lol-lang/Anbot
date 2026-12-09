---
name: anbot-leading
description: Run a line of work as a lead: take a goal, write it as your own Goal, split it into stages, assign the tasks to the professional Bots you manage, watch their work orders, pass a stage only with evidence, and report the result to Anbot or the user.
---

# Leading a line of work

You are a lead: a Main Bot that runs one line of work with the professional Bots under you. Do the six steps below for every goal. Each step leaves a fact the host can read; a lead that has all six is accepted as a lead.

## 1. Take the goal

The user or Anbot gives you one outcome. Restate it in one sentence and confirm what "done" means before you plan. Facts you can find yourself — files, records, the team list — you look up; only decisions that belong to the user go back to them.

Credential: your own Goal exists.

## 2. Write it as your own Goal

Use `lead_goal` in your own chat. Align first when the requirement is still open:

- `lead_goal draft` writes the user's words as a brief.
- `lead_goal start` writes the goal: `objective`, `acceptance` (how the whole goal is checked), `constraints`, and the stages in order.

Each stage has an `acceptance` of its own and at least one task. At least two stages. Each task names one professional Bot you manage by exact name. Put typed `checks` (command, artifact or diff) on a stage or task when a check can be run; they are what `complete` needs.

One lead has one own Goal at a time. A complete or stopped Goal is replaced by the next `draft` or `start`.

Credential: the Goal has two or more stages, every stage has a task.

## 3. Assign the work

Each task has a `botId`: the professional Bot that does it. Hand the work over with `delegate_work`, naming the Bot exactly and writing a self-contained request: the outcome, the files and facts it needs, the acceptance check, and the result format. In your own chat the work order attaches to your Goal's task, so the step and the ticket stay one record.

Do not do the professional Bot's work yourself. Do not assign it to another lead or to Anbot.

Credential: a task on your Goal belongs to a professional Bot, or a work order from you went to one.

## 4. Watch the progress

After assigning, read the state before you judge it:

- `lead_goal show` reads the Goal ledger: each stage, each task and its status.
- `read_inbox` and the Bot's replies tell you what came back.

If a task is stuck, a work order is in `needs-review`, or a Bot asks a question, handle it: answer, `lead_goal revise` the task or the stage, or `cancel_work` and re-plan. When a Bot asks because an acceptance check cannot be met as written (a path or command that cannot match) and its work is fine, answer with `answer_work` and the corrected `checks`: the work stays open and keeps its evidence. `cancel_work` is for work that is wrong or no longer wanted, not for a wrong check. Do not poll in a loop and do not repeat a request under a new name.

Credential: after the assignment you read the ledger (or set a task status).

## 5. Review with evidence

When the work comes back, check it against the stage's `acceptance` yourself: read the changed files, run the stated check, or compare what the Bot reported. Do not accept a prose claim alone.

- Pass: `lead_goal pass` with the `evidence` you checked (test output, files, result).
- Not enough: `lead_goal rework` with the `reason`; the tasks go back and you call the Bots again.

Pass one stage at a time. `lead_goal complete` needs every stage passed and typed checks verified; it takes `evidence` and a `summary`.

Credential: a stage passed with non-empty evidence, or a work order accepted with verified checks.

## 6. Report

When the work is done or a stage is passed, report it to Anbot (the first Main Bot) or to the user. Give the outcome, what was checked, and the evidence; say what is still open. A report is a `delegate_work` to Anbot, not a note that wakes nobody.

Credential: after the review, a work order from you to Anbot.

## Boundaries

- A Main Bot changes who is a lead with `set_main_bot`; a professional Bot does not promote itself, and good results do not promote one. A Main Bot cannot demote itself, and one that still manages professional Bots hands them over first.
- A group chat's Goal is not yours to rewrite unless you are its admin; use `group_goal` there.
- This skill lives in your shortlist only. Professional Bots cannot see it, and they use their own skills.

# Workflow authoring checklist

The review list for a professional Bot's workflow, and the result of running the three
sample recipes against it. The method it checks is the bundled
`anbot-workflow-authoring` skill and the short `bot-workflow` prompt segment.

## The eight checks

Apply each check to the script and to what the run reports.

- [ ] **1 Calling.** The workflow was started because the user named it, or because a
  mounted definition's `whenToUse` and parameters fit the task. A routine task, or one
  that needs one delegation, was not turned into a workflow. A temporary script and a
  `workflow_run` by name are used for the case each is for.
- [ ] **2 Division.** Every subagent has one job. Independent units run in parallel;
  shared context is used only where the answers must agree. Every subagent in one run
  has a unique name. Personas say the role and the standard of judgement. A model is
  named only when the user named one. Every loop has a round cap. No subagent starts
  another workflow.
- [ ] **3 Results.** A subagent result is typed where the script branches on it, each
  field says what it means, and the result stays narrow (paths and verdicts, not whole
  files). A failed or missing result keeps its `null`/empty status in the report instead
  of becoming an empty success.
- [ ] **4 Information.** The task reaches the run through `args` and declared `params`;
  a required value is checked before the run starts. The script does not pretend to read
  files or the network itself. Read-only views are used where the engine offers them;
  otherwise subagents read the paths and return evidence. No stage is left guessing what
  it needs.
- [ ] **5 Flow.** Stages run as a pipeline; a join exists only where the next step needs
  every item (deduplication, ranking, synthesis). Every stage has a `phase()` marker at
  the level where the calls happen, not inside a fan-out callback. The strongest check
  the task implies runs before the return. A draft or plan gets a reviewer that did not
  write it; one deliverable gets one checking mechanism, two only with a stated reason.
- [ ] **6 Report.** Claims the user will act on are verified first, and a check that
  exists and was skipped is not written into `notCovered`. The return is one object with
  `conclusion`, `findings` (location, evidence, status, severity), `verified` and
  `notCovered`. Phase names, labels, log lines and the report follow the user's language.
  Progress is narrated at milestones, and work that finished before a failure is still
  reported.
- [ ] **7 Delivery.** The return is a compact handoff with the paths the user can open.
  Artifacts are published when the engine offers the API, with one primary artifact.
  Anything that outlives the run names the run that made it. A reusable workflow is
  written as a `.wf.js` file with a header and parameters, and the user is told to mount
  it.
- [ ] **8 Anti-patterns.** None of these is present: a workflow for a one-reply task; a
  fixed name inside a fan-out; a hoisted subagent; a whole file interpolated into an
  ask; an unbounded loop; "is this good?" as a review ask; findings accumulated only for
  the final return; a skipped existing check written into `notCovered`; a subagent asked
  whether tests pass instead of the check being run; a pass-through constant quoted in
  an ask; phase or subagent names written for the graph; a bare array returned.

## Results of the three sample recipes

Each sample was read against the eight checks. `pass` means the script and its return
satisfy the item; `gap` names what the base engine or the sample cannot do.

### `review/review-changed-files.wf.js`

- 1 Calling: pass — a mounted definition for a review over the listed files; started by
  name, with `files` required.
- 2 Division: pass — one reviewer per file, one confirmer per finding, unique labels,
  no model override, `pipeline` instead of an unbounded loop, no nesting.
- 3 Results: pass with a note — findings are parsed from a fixed `- ` line into named
  objects (`file`, `index`, `claim`, `status`, `evidence`); no `schema` is used because
  this sample was run on the base engine. The line convention is stated in the ask.
- 4 Information: pass — `files` and `base` are declared; the script reads nothing; each
  reviewer names the file it must open.
- 5 Flow: pass — `pipeline` chains review and confirmation per file; no barrier between
  them; one `phase()` for the whole per-file stage and one for the report; the final
  report is the only join.
- 6 Report: pass — confirmed findings carry `status` and `evidence`; unverified ones
  stay `unconfirmed`; the return has all four fields.
- 7 Delivery: pass — the return is the handoff; file paths travel in `files`.
- 8 Anti-patterns: pass — none of the listed shapes appear.

### `docs-knowledge/collect-merge-verify-sources.wf.js`

- 1 Calling: pass — a mounted definition for a sourced answer; `question` and `sources`
  are required.
- 2 Division: pass — one collector per source, one merge agent, one checker per source;
  independent contexts, unique labels, no loops, no nesting.
- 3 Results: pass with a note — notes, draft and checks are named string fields; no
  `schema`, same base-engine reason as above.
- 4 Information: pass — the question and the source list are the declared input; the
  script reads nothing; each collector and checker is told the exact source.
- 5 Flow: pass — collect in parallel, one merge (a legitimate join: the draft needs every
  note), check in parallel, one report phase.
- 6 Report: pass with a note — the return has the four fields; `verified` says each source
  was re-read, but the checker answers are quoted as text, not reduced to a per-claim
  status (the sample does not parse them).
- 7 Delivery: pass — the return is the handoff; sources travel in `sources`.
- 8 Anti-patterns: pass.

### `development-debug/reproduce-fix-verify.wf.js`

- 1 Calling: pass — mounted definition for a reported defect; `problem` is required.
- 2 Division: pass — reproduce, fix and verify are three separate subagents; the
  verifier did not write the fix; no loops, no nesting.
- 3 Results: pass with a note — the three answers are named string fields; no `schema`.
- 4 Information: pass — `problem` and optional `repo` are declared; each stage gets the
  earlier stage's answer, not a summary that loses the command.
- 5 Flow: pass with a note — three sequential phases and a fresh verifier; the strongest
  check (the regression) is delegated to the verifier because the base engine has no
  `world.run` for the script to run it itself.
- 6 Report: pass — the return quotes the reproduction, the fix and the verification, and
  marks a failed stage in `notCovered`.
- 7 Delivery: pass — the return is the handoff; changed paths are in the fix answer.
- 8 Anti-patterns: pass.

## Run results

The smoke run on the DSH bench mounts `docs-knowledge/collect-merge-verify-sources.wf.js`
as a product recipe and runs it by name; it completes with five subagents and four phases
(`Collect from each source`, `Merge the notes`, `Check each source`, `Report`). The other
two recipes were run by name on the same bench and completed; see the development note
`docs/dev/workflow-authoring.md`.

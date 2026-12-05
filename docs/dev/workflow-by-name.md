# Workflow by name (#71): how to run it, and what it is made of

The host half of "a professional Bot runs a saved workflow by name": parameter declarations,
three definition scopes, mounts on a Bot, the `workflow_run` and `workflow_list` tools, and the
`bot-workflows` prompt segment. The client half (panels, cards) is a separate change.

## Run it

```sh
sh scripts/setup.sh --plugin-only          # from the worktree root, once
cd ds-bot
DSH_HARNESS="$PWD/dev/harness" npm test
node scripts/build-client.mjs --check
DSH_HARNESS="$PWD/dev/harness" npm run lint
```

The bench uses the mock model and its own data in `.dsh-test-<name>/`:

```sh
cd ds-bot
DSH_HARNESS=/path/to/deepseek-harness CONTEXT_WINDOW=100000 CHECK_RATIO=0.45 \
  dev/bench.sh smoke 3198 8898 reset
node dev/smoke.mjs smoke 3198
dev/bench.sh smoke 3198 8898 stop
```

The bench prints a login URL with a token; never paste it into a report or a commit.

## How it is built

- **Definitions** (`src/host/workflow-definitions.js`): a header `params` object
  (`type`, `default`, `required`, `description`) replaces the old `args` object; an old file's
  `args` keys become defaults with inferred types. `prepareArgs` fills defaults and reports a
  missing or wrongly typed parameter by name before a run starts. `readDefinition` hashes the
  file bytes; `definitionScopes` and `resolveDefinition` order the scopes product → project →
  global, so a recipe cannot be shadowed.
- **Mounts** (`src/host/workflow-runs.js`): `bot.workflowMounts[]` keeps the name, definition
  id, source, preset (product only), mode (`always` / `catalog`), the mount-time sha256 and
  `mountedAt`. A project or global mount is valid only while the file still hashes to that value;
  a product mount stays valid with a changed file and the card shows `currentHash`.
- **Tools**: `tools.js` defines `workflow_list` and `workflow_run` with the other team tools,
  so the existing per-Session scope and group mask apply. `workflow_run` starts the run through
  DSH's `workflow` tool with a pre-approved call id, so the run stays a DSH job and its events
  stay `tool-workflow/*`; the model's own call always goes through the normal approval card.
  `workflow-runs.js` puts the resolved definition on the card as `detail.workflow` (read by
  `approvals.js` through `rt.workflowRunCallDetail`).
- **Prompt** (`src/host/prompt.js`): a separate `bot-workflows` section (order 10320) asks
  `rt.workflowSectionText`; it appears only for a model-route Bot outside a group, and only
  while something is mounted.
- **Runs**: by-name starts write `definitionId`, `definitionSource`, `definitionPreset?`,
  `definitionHash` and the actual input (`args`) onto the run's index row; after a restart the
  run reads its script from the definition and its input from that row, and "run again" uses
  that row's input, never the definition's current defaults.

## Verify

- `test/workflow-by-name.test.js` covers defaults and validation, old `args` as defaults, the
  three scopes and their priority, mount validity for project/global and product, the approval
  card payload, the run record, the prompt segment (always lines, catalog count, no group
  segment), unmounting, and rerun input.
- The smoke's named-workflow steps mount a global definition, let the Bot call `workflow_run`,
  answer the confirmation card, wait for the run, and check the index row's source, hash and
  input.

## Pitfalls

- Adding prompt text or tools moves every Bot's prompt: the smoke's in-place compaction steps
  are calibrated to prompt length. Re-measure the first round's token count and the first
  condensed part's margin before changing those steps' message sizes.
- Do not add the tools in a module installed after `tools.js` if a test pins the last team
  tool: keeping `read_browser` last is why the two tools are defined in `tools.js`.
- Starting the run from `workflow_run` must use a pre-approved call id; otherwise the inner
  `workflow` call raises a second approval and the tool never returns.
- Two saves to one definition file race on Windows: `saveDefinition` chains saves per target
  path, so the later call lands later (#122).
- A test fixture without workspace services can throw in `teamFolder`; the project scope falls
  back to the Bot's own `workDir`.

# Workflow by name (#71): how to run it, and what it is made of

The host half of "a professional Bot runs a saved workflow by name": parameter declarations,
three definition scopes, mounts on a Bot, the `workflow_run` and `workflow_list` tools, and the
`bot-workflows` prompt segment. The client half (panels, cards) is in the Interface section
below.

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
  `args` keys become defaults with inferred types. `prepareArgs` reads the same
  `definitionParams` the list shows, so those inferred types are checked too: a wrong value is
  refused before the script sees it. `readDefinition` hashes the file bytes;
  `definitionScopes` and `resolveDefinition` order the scopes product → project → global, so a
  recipe cannot be shadowed.
- **Mounts** (`src/host/workflow-runs.js`): `bot.workflowMounts[]` keeps the name, definition
  id, source, preset (product only), mode (`always` / `catalog`), the mount-time sha256 and
  `mountedAt`. A project or global mount is valid only while the file still hashes to that value;
  a product mount stays valid with a changed file, and `mountView` marks it `changed: true` while
  carrying `currentHash`. The mount card and `workflow_list` name that current hash (the
  confirmation card and the run detail already used it); `workflow_list` also says `File changed`.
- **Product scope by preset**: each folder under the product directory is one professional preset.
  `scopesFor` only includes the folder of the Bot's own preset (`bot.preset` on the roster record).
  The roster has no field that records a professional preset yet (it waits for the preset record,
  #127), so a Bot without one gets no product recipe: `workflowDefinitionsView` leaves them out,
  `workflowMountsView` marks a product mount left from earlier `invalidReason: 'no preset'`, and
  `workflow_list` and `workflow_run` name the same reason. A mount of another preset reads
  `invalidReason: 'preset'`.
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
- **Publishing recipes**: the product scope's default directory is `ds-bot/workflows`, but
  `ds-bot/package.json`'s `files` does not list `workflows/` yet. A checkout reads the folder
  because it sits beside the package; an installed copy has an empty product scope until
  `workflows/` joins `files` in the change that first ships a recipe.

## Verify

- `test/workflow-by-name.test.js` covers defaults and validation, old `args` as defaults and
  their inferred types being checked, the three scopes and their priority, the per-preset product
  filter (two presets with the same recipe name, and no product recipe without a recorded
  preset), mount validity for project/global and product (including `changed`), the approval
  card payload, the run record, the prompt segment (always lines, catalog count, no group
  segment), unmounting, and rerun input.
- `test/workflow-runs.test.js` covers the channel's `workflow-mount`, `workflow-unmount` and
  `workflow-mounts`: the request body reaching the Bot record, a read-only host refusing the
  writes, and `invalidReason: 'missing'`.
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
- `bot-workflows` used to share order 10320 with `bot-memory`; it now has 10330, and any new
  prompt section needs its own value, since equal orders fall back to install order.
- A product recipe does not appear for a Bot that records no professional preset. A dev-app
  picture seeds `bot.preset` in the throwaway state before launch and puts the recipe under
  `app/node_modules/ds-bot/workflows/<preset>/`, the package copy the app loads.


## Interface

The client half shows the three scopes, the mounts and the start that waits.

- **Saved workflows** (`workflow-panel.js`, `SavedWorkflows`): one row per definition from
  `workflow-definitions { botId }`, with its source (Product / Project / Global) and the first
  twelve hash characters. Product recipes have no Delete (the host refuses). Delete and Run send
  `{ id, botId, source, preset }`, because two scopes can share an id. A definition whose
  required parameter has no default shows "Needs arguments; ask the Bot to run it." instead of
  Run: the panel has no input fields, and a start without that value would only be refused.
- **Mounting card** (`workflow-settings.js`, `BotWorkflowsCard`), after the capabilities card:
  reads `workflow-mounts` and `workflow-definitions` for the Bot. A valid row's three tiers call
  `workflow-mount` (Always on / In catalog) or `workflow-unmount` (Off); a changed file row offers
  Mount again at the same mode, a missing one offers only Unmount. A changed product mount keeps
  its tiers, shows `currentHash` and the File changed line. Mount a workflow lists the definitions
  not mounted by name and mounts one as always.
- **Confirmation card** (`workflow-run.js`, `WorkflowRunReviewCell`, wired for `workflow_run` in
  `cells.js`): reads `detail.workflow` off the approval, so it shows name, description, actual
  arguments (one row each), source and hash. Answers go through `approval-answer`.
- **Run detail** (`RunDefinition`): a by-name run's Source line reads `Product · <hash>` and a
  Parameters line carries the input it started with.

### Run and verify

`npm run build`, `npm test` and `npm run lint` as above. `test/workflow-by-name-client.test.js`
covers the list, the mount card, the confirmation card and the run-detail facts. The screenshots
under `docs/design/screenshots/workflow-by-name/` were taken in the dev app on throwaway
`ANBOT_HOME`/`ANBOT_SHELL_DATA` with the mock model: a Bot whose record carries `preset` `review`,
one product recipe mounted always plus a second one whose file moved after mounting (catalog,
current hash, File changed), the project one catalog, the global file changed after mounting; a
`workflow_run` starts from the confirmation card, and its Definition tab shows the saved list,
including the row whose required parameter has no default and therefore has no Run button. The
confirmation and missing-parameter pictures are unchanged.

### Pitfalls

- jsdom needs `requestAnimationFrame` and `cancelAnimationFrame` copied from `dom.window`;
  `Segmented` uses them, and without them the mount-card test dies in `cancelAnimationFrame`.
- The app theme is a user setting (account menu -> Interface theme); the emulated media query
  alone leaves the app light.
- The Bot settings open from the Bot tile's context menu (`Edit Bot`), not the gear (that opens
  the Settings overview). In the app, `update-bot` needs `changeEngine: true`, and pick a served
  model such as `deepseek-official/deepseek-flash` for the mock.

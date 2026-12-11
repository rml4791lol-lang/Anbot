# Workflow authoring (#73): how to run it, how it is built, how to verify it

The calling rules for a Bot that has the workflow tool, the bundled authoring skill, and
the three product recipes a professional preset brings. The engine is unchanged.

## Run it

```sh
sh scripts/setup.sh --plugin-only --without-harness
cd ds-bot && DSH_HARNESS="$PWD/dev/harness" npm test
node scripts/build-client.mjs --check
DSH_HARNESS="$PWD/dev/harness" npm run lint
DSH_HARNESS="$PWD/dev/harness" node --import ./test/harness-resolve.mjs \
  --import ./test/drain.mjs --test --test-timeout=120000 test/workflow-authoring.test.js
node dev/skill-overlap.mjs /path/to/reference.md   # the reference is not in the repo
```

The smoke adds three steps after the by-name workflow steps: load the skill, mount a
product recipe, run it by name. It uses the bench the README names; the "chat answers
while a long workflow runs" step is load-sensitive (#92).

## How it is built

- **Prompt segment** (`src/host/workflow-runs.js`): `bot-workflow`, order 10315, text
  from `workflowRulesText`. It is empty unless the Session belongs to a model Bot, is
  not a group round or a group task, is not a local-agent route, and
  `ctx.tools.get('workflow', agent)` finds the tool. It carries the calling rules, the
  two by-name tools and a minimal base-engine script template.
- **Skill** (`src/host/skills/anbot-workflow-authoring/SKILL.md`): eight sections in the
  issue's order. `goal-skills.js`'s `anbot-engineering` provider serves it from every
  preset's skill list with `source: 'bundled'`, rank 550. The provider is read-only;
  `skill` only loads it.
- **Preset recipes** (`workflows/<preset>/*.wf.js`): `review` reviews each file and
  confirms each finding with a fresh reviewer; `docs-knowledge` collects, merges and
  checks sources; `development-debug` reproduces, fixes and verifies. They use only
  `agent`, `parallel`, `pipeline`, `phase`, `log` and `args`, the engine this product
  ships. `package.json` `files` includes `workflows/`.
- **Mount on creation** (`roster.js`, `channel.js`, `bot-draft.js`, `create-bot.js`): the
  Create Bot form sends the applied professional preset id as `preset`; `buildBot`
  checks it against `engineeringPresets`, stores `bot.preset`, and asks
  `workflowPresetMounts(preset)` for the preset's definitions as `catalog` mounts. The
  existing mount card changes a mount to always-on or removes it.

## Verify

- `test/workflow-authoring.test.js` checks the segment's audience (tool present or not,
  group, group task, local route, non-Bot), that the eight team-rule sections stay eight,
  the bundled skill in every preset and its headings, the three preset mounts and their
  validity, mode changes, and that every recipe has a header, required parameters and
  only base-engine hooks.
- `test/roster.test.js` creates a Bot with `preset: 'review'`, checks the catalog mount
  and the mode change, and refuses an unknown preset. `test/create-bot.test.js` and
  `test/create-bot-form.test.js` check that the form sends `preset` only after a
  recommendation was applied.
- The smoke's "Chief loads the workflow authoring skill" checks the skill call and a
  token jump in the next request; "Chief runs the product recipe by name and it
  completes" checks the card, index row and four phases. The other two recipes were run
  on the same bench with `workflow_run` and completed.
- `node dev/skill-overlap.mjs <reference>` prints `identical normalized sentences: 0`.
- The screenshot `docs/design/screenshots/workflow-authoring/preset-mounts.png` shows the
  mount card of a Bot made from the `review` preset, with the recipe in catalog mode.

## Pitfalls

- The prompt segment moves every Bot prompt. The smoke's in-place compaction steps are
  calibrated to prompt length: `bot-workflow` added 342 mock tokens, moving the measured
  rounds from 42,415 and 43,784 to 42,757 and 44,126; the comment in `dev/smoke.mjs`
  carries the numbers. Re-measure when the text changes.
- `send` in `dev/smoke.mjs` only queues the message; the turn runs during the step's
  `settle`. A step that reads the mock log inside its own `run` must wait for the entries
  itself, as the skill-load step does.
- Product mounts stay valid when the package changes; project and global mounts do not.
  A recipe's mount record needs `source: 'product'` and `preset` when mounted by API.
- `workflow_run` always asks first. The smoke answers the card; a script that starts one
  and waits without answering waits until the timeout.
- A phase marker inside a `pipeline` stage stamps every item; keep the marker at the
  top level and let the declared phases match the top-level `phase()` calls.
- `ds-bot/workflows/` is not in the global gitignore, but check `git ls-files` against
  the disk after adding a directory; a name such as `lib/`, `build/`, `dist/` or `parts/`
  is ignored silently.

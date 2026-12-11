# Agent preset copies and the desktop engine overlay

This piece is the #67 half that changes what a Bot's Agent preset copy stores, and the desktop Host's launch-time overlay that mounts `ds-bot/workflow-engine` in the standard preset. The engine plugin itself is the other half; here the plugin is only a row in the overlay.

## Run it

```sh
sh scripts/setup.sh --plugin-only
node -p "require('./ds-bot/dev/harness/node_modules/@deepseek-ai/dsh/package.json').version"   # 0.2.2-rc.5
cd ds-bot && DSH_HARNESS="$PWD/dev/harness" node --import ./test/harness-resolve.mjs --import ./test/drain.mjs --test test/bot-preset-copies.test.js
cd ../app && node --import ./test/reset-env.mjs --test test/goal-patch.test.mjs
```

The full gate from the worktree root:

```sh
DSH_HARNESS="$PWD/ds-bot/dev/harness" sh scripts/gate.sh
```

`app/node_modules` is needed for the app tests; `setup.sh` installs it when it is run without `--plugin-only`.

## How it is built

### Preset copies (`ds-bot/src/features/bot-spec/host/bot-presets.js`)

- A new copy writes `base`, `revision` and `plugins` to `<Anbot data dir>/preset-copies/<binding id>.yml`; `presetBinding` in `state.json` stays `{ id, base }`. Old copies keep `revision` and no file.
- For `standard`, `plugins` is the baseline with the row in the `delegation` group removed; the row is either `@deepseek-ai/dsh-workflow-ptc` or `ds-bot/workflow-engine`. At open, the current baseline's row is inserted back at its current index.
- `ptc` and `cordis` keep the whole baseline.
- At open: remembered plugins equal to the current baseline (minus the engine row) means auto-update the `revision`; a difference mounts the remembered rows and sets a `changed` notice; a registration DSH lists as `broken` registers the current baseline and sets an `updated` notice. Other registration failures leave the copy alone and propagate.
- A new-style binding (`{ id, base }`) whose copy file is missing, does not parse, or has the wrong shape is rebuilt from the current baseline and mounted with an `updated` notice. A read that fails for another reason (a lock, a permission change, an I/O error) is raised and the copy is kept, so a temporary condition never rewrites the remembered rows. The file is written through a temporary file and renamed, so a crash leaves the old file rather than a truncated one. Only a legacy hash-only binding keeps the "restore the previous definition" refusal.
- Old hash-only copies: equal hash migrates to the file; otherwise `<DSH_HOME>/profiles/engine-row.yml` (keys `base`, `group`, `index`, `row`) reconstructs the pre-swap baseline via the same YAML dialect, and a matching hash migrates; a mismatch keeps today's "restore the previous definition" error. A migrated binding drops its `revision` and the team is saved.
- `refreshBotPreset(binding)` rewrites the file from the current baseline, clears the notice and unmounts. It does not rebind a running Session: the new rows mount the next time the Bot opens a Session (a new one or a restored one), and the notice says so. `dropBotPreset` deletes the file; the plugin-dispose cleanup only unmounts. A copy whose registration failed is deleted again, so no orphan file is left.
- The `changed`/`updated` notice reaches the client as `presetNotice` on the `bot-runtime` view and is drawn in the Bot's Session capabilities; `changed` also offers `preset-update`.

### Desktop overlay (`app/src/goal-patch.mjs`)

- `goalPatch(profile, engine = false)` and `reconcileGoal(profile, engine = false)`. The switch defaults off: the `ds-bot/workflow-engine` plugin is the other half and is not in this package yet, so mounting its row would break the standard preset and the app would not reach the team window. The change that lands the engine plugin turns the default on.
- With `engine: true`, every restatement of `preset-standard` replaces the `workflow-ptc` row in the `delegation` group with `{ id: 'workflow-engine', name: 'ds-bot/workflow-engine', config: { journal, resume, escalate, holes, world, report, budget } }`, all `false`. The standard preset is restated even when it has no goal row.
- `ptc` and `cordis` are restated only to drop their goal rows; other presets keep the old rule.
- `reconcileGoal` also writes `<DSH_HOME>/profiles/engine-row.yml` with the swapped-out row and its index when `engine` is on, or removes the file when this launch swaps nothing.

## Verify

- `docs/design/screenshots/preset-copies/`: the desktop app on a throwaway data folder with the mock model. One Bot was created on the `standard` preset through the Create Bot form; a throwaway profile patch then changed one field of the standard baseline (the persona prefix) outside the engine row. `app-notice-dark.png` and `app-notice-light.png` show the changed notice and `Update preset` in the Bot's Session capabilities; `app-notice-updated-dark.png` shows the same section after the action, with the notice gone.
- `app/test/goal-patch.test.mjs`: real `dsh-web-app` presets composed with the generated overlay; standard has one engine row and no goal row, ptc/cordis only lose their goal rows; `engine: false`; no-goal standard; `engine-row.yml` present/removed.
- `ds-bot/test/bot-preset-copies.test.js`: off-copy opened on, on-copy opened off, legacy migration with only the engine swap, legacy rejection when DSH also changed, changed baseline outside the engine row, unmountable remembered rows, missing and corrupt new-style copies rebuilt, invalid copy id refused by the update action, failed creation leaving no file, migrated binding dropping its `revision`, ptc full copy, drop.
- `ds-bot/test/agent-preset.test.js` keeps the creation/restart behavior; its restart case now reuses one data directory because the copy lives beside `state.json`.
- `ds-bot/test/bot-runtime-view.test.js` and `i18n.test.js` cover the new view field and the three new strings.

## Pitfalls

- The baseline revision is the SHA-256 of `readDocument().content`, and that content is `dump(plugins, { schema: entryListSchema, noRefs: true, lineWidth: -1 })`. Reconstruction must use the same dump options, or the legacy hash never matches.
- Do not delete copy files from the `ctx.effect` cleanup that runs on plugin dispose: it also runs on every restart and would wipe every copy. Only `dropBotPreset` removes a file.
- The engine row is nested inside the `delegation` group; looking for its name among the top-level preset rows finds nothing.
- Test runtimes read `<DSH_HOME>/profiles/engine-row.yml`, so the test helper sets `DSH_HOME` to its temporary home. Without it a test would read the user's real DSH data.
- A copy is tied to its Anbot data directory. A test that reuses `state.json` in a new temporary home now has no copy file; restart tests must reuse the same home.
- `composeOwnedRow` merges the preset's `config`; pass only `{ plugins }` as the override, or the restated row carries fields it did not mean to change.

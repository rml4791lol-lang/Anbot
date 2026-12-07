# The Workflow engine entry

Anbot's Workflow engine is the second plugin entry of the `ds-bot` package:
`ds-bot/workflow-engine` (source `ds-bot/src/workflow-engine/`). It replaces DSH's
`@deepseek-ai/dsh-workflow-ptc` row in the standard Agent preset and reaches parity
with it before adding capabilities. #67 engine half; the preset-copy rules and the
desktop overlay are the other half.

## Run it

```sh
cd ds-bot
npm run build                                  # regenerates client.js, link.js and guest-source.js
node --import ./test/harness-resolve.mjs --import ./test/drain.mjs --test \
  test/workflow-engine-parity.test.js test/workflow-engine-seams.test.js \
  test/workflow-engine-registry.test.js test/workflow-engine-guest.test.js test/plugin-entry.test.js
```

The bench mounts the engine with `ENGINE=anbot`, which is the default since #68 and
#69 turned the journal, the resume, the questions and the holes on; `ENGINE=ptc` keeps
DSH's base engine for comparison:

```sh
cd ds-bot && ENGINE=anbot DSH_HARNESS=<dsh checkout> CONTEXT_WINDOW=100000 CHECK_RATIO=0.45 \
  dev/bench.sh smoke 3187 8887 reset && node dev/smoke.mjs smoke 3187
```

`dev/engine-patch.mjs` is bench-only: it restates the real `dsh-web-app` standard
preset with the same engine row the desktop overlay writes. Delete it when the
bench can call `app/src/goal-patch.mjs`; it is not the product generator.

## How it is built

- The host and script-execution halves of `@deepseek-ai/dsh-workflow-ptc` 0.2.2-rc.5
  are ported to plain JavaScript (`index.js`, `run.js`, `meta.js`). No internal
  module is imported; source, license and review evidence are in `NOTICE`,
  `THIRD_PARTY_COMPONENTS.md` and `docs/reuse/code-reuse-registry.json`.
- `guest.mjs` is the self-contained ESM the confined PTC process imports; it travels
  inside the program as a data URL. `scripts/build-workflow-guest.mjs` embeds it in
  `guest-source.js` (commit both; a unit test fails when they differ).
- `start()` validates meta, the script body and the caps synchronously, then returns
  a run whose result never rejects. The six `workflow/*` events use DSH's
  `emitWorkflowEvent`, so `anbot-workflow/*` events use the same dispatch path.
- The seven capability switches (`journal`, `resume`, `escalate`, `holes`, `world`,
  `report`, `budget`) are booleans in the engine row config, all `false` in this
  slice, with no behavior yet. The engine registers `{ name, version, capabilities }`
  with `ds-bot`'s `dsBotWorkflowEngine` service; the read-only `workflow-engine`
  endpoint returns `{ engine, instances }`.
- The desktop app opens the mount explicitly with `reconcileGoal(profile, true)` in
  `app/src/host.mjs`, so it does not depend on the overlay generator's default.

## Verify

- `test/workflow-engine-parity.test.js` runs `SURVEY`, `LONG` and `REVIEW` against
  DSH's engine and the port with fake seams, normalizes run and child ids, and
  compares every event name, order and payload; it also compares synchronous
  rejection codes.
- `test/workflow-engine-seams.test.js` proves the four preconditions: the
  preset-scoped engine reaches ds-bot's root service, `anbot-workflow/*` events
  reach the root listener, the real standard preset composes to exactly one engine
  row, and the row shape is a loadable plugin.
- `test/plugin-entry.test.js` covers the package `exports`/`files` entry contract;
  `npm pack --dry-run` must list `workflow-engine.js` and `src/workflow-engine/`.
- The bench smoke ran all 67 steps under Node 22 and Node 24, once per engine;
  `ENGINE=anbot` also shows up in `POST /api/bot` `workflow-engine`.

## Pitfalls

- Editing `guest.mjs` without rebuilding leaves a stale embedded copy; run
  `npm run build` or `node scripts/build-workflow-guest.mjs`.
- The engine row is nested inside the `delegation` group, which isolates
  `workflowEngine`; do not look for the row at the preset's top level.
- A second engine row in the same preset fails the whole preset mount; the overlay
  must replace `workflow-ptc`, never add beside it.
- The parity test's fake PTC runtime executes the guest in the test process; it does
  not replace the bench, which proves the confined process and the preset mount.
- The smoke step that chats while a long workflow runs is load-sensitive (#92/#130);
  rerun it before calling it a failure.

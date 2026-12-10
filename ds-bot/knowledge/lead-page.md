# Lead page

The lead page is the main-area page for one lead (`负责人`): its routes (`路径`, goals) as a star
map (flat, 3D or the lead's own session), the same stages as a table below, and one stage's card
beside it. It opens from the lead's row in the left column and has its own main-panel key,
`lead:<id>`. The design is `docs/plans/2026-12-03-evolution-and-grades.md` §10.3; the prototype
is `docs/design/desktop-prototype/src/lead-view.js` and `routes.js`.

## Run it
```sh
cd ds-bot && npm run build
cd .. && DSH_HARNESS="$PWD/ds-bot/dev/harness" sh scripts/gate.sh
```
The dev app loads `app/node_modules/ds-bot`; after every build refresh it with
`syncAnbotPackage` from `app/scripts/before-pack.mjs`. A throwaway run needs `ANBOT_HOME`,
`ANBOT_SHELL_DATA`, the mock model on `DEEPSEEK_BASE_URL`, and the Electron binary with
`--remote-debugging-port`. A host change also runs the smoke bench (`dev/bench.sh`).

## How it is built
- **Host read.** `src/host/routes.js` `routesOf(leadId)` collects every goal of a group where the
  lead is `room.admin`, then the lead's own goal from `bot.goal` (one object, same shape as a
  group goal), leaves stopped goals out, and sorts all of them by `createdAt`. This version only
  reads `bot.goal`; #112 adds the writer and the tool.
- **Nodes.** `src/shared/left-column.js` `stageStateOf` derives `done`, `working`, `review`,
  `blocked` or `next` from the goal's own facts (passed stage, task statuses, `goal.idle`, a work
  ticket on `needs-review`/`need_input`, a member waiting for approval). `routeOf` returns both
  the column's `stages` and the page's `nodes` (`label`, `state`, `how`, `by`, `reworks`,
  `passed`, `verification`, `evidence` newest first; `note` has no source and is absent). Evidence
  roles follow acceptance, not the speaker: a verified record is `passed`, a rejected unit is
  `failed`, a Bot's own words are `said` and do not count, everything else has no mark.
- **Panel registration.** `index.js` registers one `main` panel per lead as `lead:<id>`; the
  roster decides which keys are live (`installLeadPanels`). The sidebar's lead row opens it; its
  chevron still folds the professional Bots.
- **Page.** `src/client/lead-page.js` draws the prototype: header name/summary/legend/segmented
  control, a flat SVG map with the lead at the origin, a 3D canvas with a perspective camera
  (drag orbits, wheel zooms, click picks), the session form (`StarMap` over the lead's own chat),
  the steps table, and the step card. Clicking a star or a row opens the card; clicking elsewhere
  or pressing Escape closes it; no ring or frame marks hover or selection.
- **Session form.** `useStarSession` (moved out of `star-page.js`) is the one reader: host pages
  of `session-events`, then the session's live source. The page reuses the #110 `StarMap`, with
  the team's theme key, so both the section page and the lead page draw the same way.

## Verify
- `test/routes.test.js` — routes in `createdAt` order, stopped goals out, every node state, an
  idle goal (not blocked), `by` dedupe, evidence newest first and its roles/count, unknown Bot,
  and an empty lead.
- `test/left-column.test.js` — state derivation from facts, route nodes, the one-line summary.
- `test/lead-page.test.js` — the header counts, the legend, the three forms, empty state, star
  and row cards, click-away, the talk button, a failed read without the empty state, a
  vanished step closing its card and the card staying closed when a step returns in its
  place, and that leaving the 3D form cancels its frame and
  observer while the session reader unsubscribes.
- `test/star-page.test.js` still covers the moved session reader.
- Pictures in `docs/design/screenshots/lead-page/`: `app-lead-flat-dark.png`, `-3d-dark`,
  `-card-dark`, `-session-dark`, `-light`, `-en`, `-empty-dark`, plus `proto-lead-flat.png`
  and `proto-lead-3d.png` rendered from the prototype.

The pictures came from a throwaway home (`ANBOT_HOME`/`ANBOT_SHELL_DATA` under `/tmp`) with the
mock model. `厨师` was made through `create-bot` and `set-main`; `工程师` came from its chat with
`调用 create_bot`; `发布组` (`厨师` admin) came from `create-room`; its goal `发布前检查` (three stages,
`工程师` on each) started from the group chat with `调用 group_goal`; two stages passed with evidence.
`宇航员` is a second lead with no goal, for the empty state.

## Pitfalls met
- **The panel key must exist before `selectPanel`.** A keyed `main` panel needs an exact key; a
  fixed `lead` key cannot take `lead:<id>`, and `selectPanel` throws on an unregistered id. The
  page registers one entry per lead and drops the key when the lead leaves the roster.
- **Hooks after an early return fail lint.** The page returns `null` until the roster has the
  lead, so every hook (including `useRegistry`, `useSidebarPref`, `useFrame`, `useUi`) is called
  before that return.
- **A test that compares a DOM node to `null` can hang.** `assert.equal(document.querySelector(...),
  null)` makes Node inspect a live jsdom tree when it fails; use a boolean (`assert.ok(node === null)`).
  A pending `requestAnimationFrame` also kept the test file alive.
- **The style gate reads the source, not the canvas.** The prototype's `rgba(...)` helper for the
  3D glow is a hard-coded colour; the canvas uses `'transparent'` as the second gradient stop.
- **Tokens on the canvas are resolved at every draw.** A theme change reaches the 3D map through
  the page's `themeKey` effect and a watcher on the theme attributes (a reduced-motion canvas draws
  no frames); the canvas never keeps a colour table. The 3D mount depends on the lead's id and the
  routes, not the roster object, so a roster update does not reset the camera.
- **jsdom has no canvas, `ResizeObserver` or global `requestAnimationFrame`.** The 3D mount guards
  all three and still draws nothing; the table and cards remain testable.
- **A route answer that says the same is not a new answer.** Every read made a new routes array,
  so a roster revision that changed nothing on this page built the 3D map again and reset its
  camera. `useLeadRoutes` keeps the value it has when the new answer is equal to it
  (`test/lead-line.test.js`).
- **A failed read is not a lead without routes.** Until something is read the lines are empty;
  the page shows the read's message alone then, and the sentence of an empty lead only after a
  read that found none.
- **A stage's verification can name a Bot's own words.** `evidenceRoleOf` reads the record's
  state first: a `reported` record is `said` even when the verification lists its id. A test
  fixture once named one as the passed record.
- **`client.js` is generated.** Edit `src/client/`, build, and commit both.

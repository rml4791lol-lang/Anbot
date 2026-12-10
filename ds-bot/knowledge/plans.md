# Plans

The Plans page (#103): the account menu's Upgrade plan row, the page it opens, and the
simplest real plan record. Prices, billing periods and limits are deliberately absent.

## Run it
```sh
cd ds-bot && npm run build        # src/client -> client.js
cd .. && DSH_HARNESS="$PWD/ds-bot/dev/harness" sh scripts/gate.sh
```
The dev app reads a copy of `ds-bot` under `app/node_modules/ds-bot`; refresh it with
`syncAnbotPackage` from `app/scripts/before-pack.mjs` after each build. A throwaway
window needs `ANBOT_HOME`, `ANBOT_SHELL_DATA`, the mock model on `DEEPSEEK_BASE_URL`
and the Electron binary with `--remote-debugging-port`.

## How it is built
- **Record.** `state.plan` is `{ id, since }`: the tier and when it began. A fresh team
  gets `{ id: 'free', since: <now> }` at load, and a saved team without it is filled in
  the same way (`adopt`, `src/host/store.js`). `normalizePlan` (`src/host/plan.js`) falls
  back to `free` for an id outside `PLAN_TIERS` and keeps `since`. There is no write path.
- **Tiers.** `PLAN_TIERS` in `src/host/plan.js` is the one table: ids `free`, `basic`,
  `pro` and names Free, Basic, Pro. Changing a tier changes that table only.
- **Endpoint.** `plan` is a read-only `POST /api/bot` endpoint (`src/host/channel.js`,
  `READS`), answered by `rt.planView()` (`src/host/plan.js`). It returns the current
  record, the three tier names and `counts`: professional Bots (roster minus
  `mainBotIds`), scheduled tasks (`schedulesView().tasks.length`), and working folders
  (the `workDir` and `extraDirs` saved on Bot records, counted once each).
- **Page.** `src/client/plan-panel.js` registers `shadow('main', { key: 'plan' })` and
  draws one card per tier. The current card shows `¥0` for the free tier, the three real
  counts and the line Your plan now. The other cards show Not connected yet at the price,
  Not decided yet in each row, and an Upgrade button whose notice says upgrades are not
  connected yet. The page aborts its read when it unmounts.
- **Entry.** `src/client/account-menu.js` adds Upgrade plan after Usage and Updates; it
  opens the main-area panel `plan` and closes the menu, like the other page rows.
- **Copy.** English source in `src/client/i18n.js` (`ZH`) and in the five locale files;
  zh-TW is derived.

## Verify
- `test/plan.test.js`: the record and counts through the real channel and a fake DSH
  schedule service (two professional Bots, one task, two folders); no service means zero.
- `test/store.test.js`: a fresh team gets the record, old data gets it at load, an unknown
  tier falls back to free and keeps `since`, and a valid tier is kept.
- `test/plan-panel.test.js`: the current card's line and counts, the other cards' Upgrade
  and Not decided yet rows, the header, the notice, and the aborted read on unmount.
- `test/account-menu.test.js`: Upgrade plan is a row and opens panel `plan`.
- Pictures: `docs/design/screenshots/plans/` (`proto-plan.png`, `app-plans-dark.png`,
  `app-plans-light.png`, `app-plans-en.png`, `app-account-menu-plan-dark.png`).

## Pitfalls met
- **A saved plan makes the first save.** Old teams migrate at load, so tests that pin
  `state.json`'s revision or compare the file before and after fail unless their fixture
  already carries `plan`; `btw.test.js`, `side.test.js` and `own-keys.test.js` seed it.
- **The menu's page group needs both actions.** The plan row sits in the Usage/Updates
  group; it renders only when the shell provides `selectPanel`, and tests must pass it.

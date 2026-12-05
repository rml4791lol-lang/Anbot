# Left column

Anbot's own left column, ported from the confirmed prototype in
`docs/design/desktop-prototype/`. It follows `src/patches/sidebar.mjs`; the section UI
is gone.

## Run it
```sh
cd ds-bot && npm run build        # src/client -> client.js
cd .. && DSH_HARNESS="$PWD/ds-bot/dev/harness" sh scripts/gate.sh
```
The dev app reads a copy of `ds-bot` under `app/node_modules/ds-bot`; refresh it with
`syncDsBotPackage` from `app/scripts/before-pack.mjs` after each build. A throwaway
window needs `ANBOT_HOME`, `ANBOT_SHELL_DATA`, the mock model on `DEEPSEEK_BASE_URL`,
and the electron binary with `--remote-debugging-port`.
## How it is built
- **Entries.** `src/client/side-entries.js` is the ordered table of fixed entries:
  `{ id, label, icon, open }`. The column renders only what the table holds; 工作台 joins
  it in its own pull request and 图鉴 is there (see [dex](dex.md)). A panel id starting with `module:` counts as
  `workbench` for the active state.
- **Pyramid.** `pyramidOf(roster)` and the tier/owner rules come from
  `src/shared/left-column.js` (the host half). A professional Bot without `managers`
  is unassigned and lists under Anbot direct; a Bot with managers folds under
  `managers[0]`. Archived Bots leave their tier and list once under Archived. Folds are
  closed by default, and `inert` + `aria-hidden` while closed.
- **Rows.** `BotRow` takes `compact` (26px avatar), `grade` (the host's current grade
  letter, from `growth-dex.js`; a Bot with no applicable evidence gets none and draws no
  ring) and `note` (a lead's line, else the existing preview). The state view and the
  live answer of an unchanged poll both carry `grades`, so a window that leaves the
  180-day window refreshes the ring without a save. More than one manager adds the chain mark.
- **Lead line.** `src/client/lead-line.js` reads `bot-routes` per lead and builds
  `{routes} paths · {count} in progress|blocked` or `{done}/{steps} done`; a lead without
  routes keeps its preview. The raw response is kept and retranslated on render.
- **Account menu.** `src/client/account-menu.js` has the head/who and team-folder copy,
  rows that open a second level (language from DSH's locale, theme from `ctx.theme`, mode
  from the plugin's `layout` preference), Usage and Updates, then team activity, classic
  mode and sign-in/out. #114 adds interface size; #103 adds the plan row. The shell's
  settings launcher (`AccountLauncher`) draws the same menu.
- **Phone.** `src/client/phone-panel.js` registers `shadow('main', { key: 'phone' })` and
  draws the settings phone page. Opening a conversation clears the panel first.
- **Top and foot.** Brand on the first line, search and collapse together on the second;
  the floating switch only returns a hidden column. Foot: account seat, phone, gear, and
  the update cloud when one is available.
- **Styles.** The prototype's sheets are in `SIDEBAR_CSS` and `ACCOUNT_MENU_CSS`, tokens
  only. Classes are neutral (`.bt-side-entry*`); the lead block is `.bt-side-lead*`
  because `.bt-lead` already names a chat avatar row.

## Verify
- `test/sidebar-pyramid.test.js`: card outside the list, entries table, tiers and counts,
  closed folds and `inert`, unassigned direct Bots, archived, rail, foot, first key to
  the palette.
- `test/account-menu.test.js`: levels, pick calls, check marks, Escape back/close,
  arrow-key focus, page rows, seat name.
- `test/account-sign-out.test.js`: sign-out confirm, sign-in row, classic mode, team
  activity, launcher seat.
- `test/lead-line.test.js`: line counts.
- Pictures: `docs/design/screenshots/left-column/` (`proto-*` and `app-*`: wide dark,
  rail, light, English, account menu, account second level, lead open).
## Pitfalls met
- **The prototype's type-to-search stand-in swallows the first key.** Reproduced there:
  its `openPalette` ignores the key. The real plugin already passes `event.key`; typing
  `abc` in the dev app gave `abc`. A unit test now pins that.
- **A main-area panel does not leave when a conversation opens.** The shell keeps it until
  `selectPanel(null)`; the phone page stayed after clicking a Bot. `openSession` and
  `openAgentSession` now clear it first.
- **`.bt-lead` is already a chat avatar row.** Porting the lead block under that name broke
  chat layout; the column uses `.bt-side-lead`.
- **Building the second-level rows outside their branch read a null choice.** It threw on
  the root render; build them only while a level is open.
- **`createdBy` is not a manager.** The shared pyramid lists Bots without `managers` as
  unassigned; the seeded pictures set `managers` through `update_bot` to show folds.
- **The account menu is a component, not inline markup.** Test walkers must run it once per
  level, or hook slots shift.
- **Arrays from the jsdom bundle cross realms.** Tests use `JSON.parse(JSON.stringify(...))`.
- **The prototype has four fixed entries, this PR two.** 工作台 and 图鉴 are separate issues.
- **No add control or pencil badge exists in the confirmed column.** The prototype's direct
  row mark is the multi-manager chain plus a working dot; the chain is shown when seeded
  with two managers. `canAddDirect` has no button to gate here (#98). Grades wait for #93.
- **The group row already shows `room.preview`** ("画师：…"), which the host formats with a
  full-width colon; the seeded group needed a message before it had one.
- **Fold width.** The open column folds below `sidebarWidth + 420` (about 700px at 280),
  the same rule as the prototype; the switch hides the whole column.
- **A tool description is part of every Bot's prompt.** `create_bot` and `update_bot` sit
  in the tool list of every request, so added parameter text grows every prompt; the
  smoke bench's condense step (`Writer keeps working`, `长文 19`) is calibrated to that
  size. A change that adds description text must re-run the smoke and recalibrate the
  message size before it lands.

# Professional Bot card

The main-area page for one professional Bot: its tasks from the team's Goals, the
evidence those tasks left, its skill names, the last line of its own chat, and its
settings. The row in the left column opens it. Design:
`docs/plans/2026-12-03-evolution-and-grades.md` (the professional Bot card entry); prototype:
`docs/design/desktop-prototype/src/bot-card.js`.

## Run it
```sh
cd ds-bot && npm run build        # src/client -> client.js
cd .. && DSH_HARNESS="$PWD/ds-bot/dev/harness" sh scripts/gate.sh
```
The dev app reads `app/node_modules/ds-bot`, not `ds-bot/`; after every build refresh
it with `syncDsBotPackage` from `app/scripts/before-pack.mjs`. A throwaway run needs
`ANBOT_HOME`, `ANBOT_SHELL_DATA`, the mock model on `DEEPSEEK_BASE_URL`, and the
Electron binary with `--remote-debugging-port`. If the assigned mock port is taken,
use another free local port.

## How it is built
- **Read.** `src/host/routes.js` `botCardOf(id)` collects the Goals a Bot's tasks come
  from: every group whose admin is one of its managers, plus each manager's own
  `bot.goal`. Only non-stopped Goals; sorted by `createdAt`, then stage, then task.
  `bot-card` in `src/host/channel.js` is read-only and answers `bot/not-found`.
- **Tasks.** One row per task assigned to the Bot: `key` is goal:stage:task, `route`
  and `stage` are their titles, `state` is the task's own status.
- **Evidence.** All evidence on those tasks, newest first. A done task's records are
  `passed` (check); a record made before its stage's latest `rework` event is
  `returned` (cross); anything else is `waiting` (no icon). A record without `at`
  sorts last and waits.
- **Skills.** The names in `bot.skillShortlist`, in its order; an unreadable shortlist
  gives `[]`.
- **Its own words.** `rt.chatTail(rt.chatOf(id))?.preview`. A tail still being filled
  gives `null`, and the section is left out.
- **Grade.** The dex read model derives it and is not on this package's branch, so the
  host answers `null` and the header draws no circle. When `rt.growthDex.detail` is
  present the card returns its `Grade` object.
- **Archive.** `setFlags(id, { archived })` in `src/host/roster.js` sets the flag on a
  professional Bot; a Main Bot is refused. `Restore` is the same call with false. The
  sidebar's Archived tier already followed the flag.
- **Page.** `src/client/index.js` registers one `main` key per professional Bot,
  `bot:<id>`, like `lead:<id>`; the sidebar row opens it. `BotRow` opens a card for any
  non-Main Bot and keeps Main Bots on their own conversation.
- **Actions.** `Tell {lead}` opens the first manager's chat through `tellAbout`: it
  retains the manager's Session, asks DSH's input service to append `About {name}:` to
  the draft, then opens the chat; the panel goes away because `openSession` leaves it.
  The card has no dex entry.

## Verify
- `test/bot-card.test.js`: Goal and manager scope, task order and statuses, evidence
  order and the three verdicts, empty fields, shortlist names, `said` with and without
  a tail, grade with and without the read model, unknown Bot, archive and restore.
- `test/bot-card-page.test.js`: header with one and several managers, grade circle,
  tabs and the settings form, tasks and evidence rows, eight-then-all evidence,
  archived banner and Restore, archive asks once, Tell, no dex entry, empty card,
  read cancelled on unmount.
- `test/sidebar-pyramid.test.js`: a professional Bot's row opens its card.
- Pictures in `docs/design/screenshots/bot-card/`: `app-card-working-dark.png`,
  `app-card-settings-dark.png`, `app-card-archived-dark.png`, `app-card-light.png`,
  `app-card-en.png`, `app-card-empty-dark.png`, and `proto-card-working.png`,
  `proto-card-archived.png` from the prototype.

Seeded through the product's own API on a throwaway home with the mock model: two
leads, a storyboard Bot managed by both, a research Bot with no task, a group whose
admin is one lead, and a two-stage Goal started through a `group_goal` tool call. The first
stage was passed after the Bot reported, and the second task moved to working.

## Pitfalls met
- **A settings tab shows two headers.** The card keeps its own header and
  `BotSettingsForm` draws its hero, exactly as the prototype does.
- **The sidebar fold starts closed.** A professional Bot's row is inert until its
  lead's chevron opens, so a driver must open the fold before clicking the row.
- **`said` can be empty on the first read.** The tail fills asynchronously; the card
  leaves the section out instead of inventing a line.
- **A skill shortlist only takes real names.** Seeding a Bot with a demo skill name
  is refused; use a name in the profile's catalog.
- **The draft needs a retained Session.** `requestDraftInitialization` takes a
  borrowed binding; `tellAbout` retains one for the navigation and releases it after.
- **No grade circle on this branch.** There is no stored grade and the dex read model
  (#93) is not merged here, so the endpoint answers `null`.

# Memory library page

One main-area page for the whole team's memory (#158, with the injection check #42). It
lists every Bot, every group chat and the team, what each conversation froze into its
prompt, what it recalled last, and how much of each layer's character budget it takes.
The prototype is the confirmed one at
`anbot-evidence/day-20261206/prototypes/memory-library/`; screenshots of the implementation
are in `docs/design/screenshots/memory-library/`.

## How it is built

- **Read.** `src/host/memory-library.js` `rt.memoryLibraryView()` is served as
  `memory-library` (a `READS` entry in `channel.js`). It calls the existing
  `memory-view` for each Bot and each group, reads the frozen snapshots and last recall
  notes `memory.js` already keeps, and returns `{ limits, autoRecall, team, owners, total }`.
  It adds no write path; memory.js stays the only writer (ADR-006).
- **Page.** `src/client/memory-library.js` draws the page. The check table has one row
  per Bot or group; the rail picks whose layers show. Each Bot shows its own layer and
  the team's; a group shows its group layer; the team shows the team layer. Entries show
  "left out by the window cap" or "Saved after the freeze" from the frozen part, and the
  team page shows in how many frozen prompts an entry is. Recent changes come from
  `memory-history`.
- **Actions.** Pin, forget and undo go through `memory-pin`, `memory-forget` and
  `memory-restore`; the page re-reads the library and history after each one. Team
  entries use the Bot the team layer was read through (`team.via`). Forget and undo ask
  for a second press.
- **Entry.** The workbench's ninth card (`builtin:memory`, fixed on while memory is on)
  opens `module:memory`; the team overview's memory section links to the same page. No
  new left-column row.

## Verify

```sh
cd ds-bot && npm run build
cd .. && DSH_HARNESS="$PWD/ds-bot/dev/harness" sh scripts/gate.sh
```

Bench: `dev/bench.sh <name> <web> <mock> reset`, then create two Bots, save entries in
their chats and in team memory, open 工作台 → 记忆库. The check row and detail must show
the real counts, topics and sizes; pin turns the pin on, forget asks twice and logs the
removal, undo restores it and marks the row 已撤销. Screenshots: 1320×860 light and dark,
and 508×860 (the check starts folded where its rows stack).

## Known limits

- The frozen part is the newest snapshot a Bot's conversation saved. A long-lived chat
  whose part started before the entries were saved shows `0/0` until its next part
  freezes; the page reports the host's truth rather than guessing.
- The page re-reads on open and after actions, not on a timer.
- Recent changes show the newest 50 rows of the owner's log; "Show all" widens the
  visible slice, it does not page further than the fetched rows.

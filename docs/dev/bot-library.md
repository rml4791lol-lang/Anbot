# Professional Bot library (#188) — how it runs and how to check it

## Where things live

- `ds-bot/presets/<id>.json`: one built-in entry per file (17). `src/shared/bot-library.js`
  loads them, builds `instructions` from methods/acceptance/output and exports
  `botLibrary`, `engineeringPresets` (the ten old ones) and `isBuiltinPresetId`.
- `ds-bot/src/features/team/host/library.js`: `libraryView`, `libraryEntry`, `libraryDefaults`,
  `recordBotLibraryEntry`, `deleteBotLibraryEntry`, and the `list_professional_bots` tool.
  User entries live in `state.library`, keyed `user-<uuid>`; `store.js` drops an entry
  that fails a type, id or length check on load and names it in the log, but cuts an
  overlong `instructions` and keeps the entry.
- `roster.js` `buildBot`: a library entry fills the default name and role label in the
  interface language (Chinese when no browser locale is known), role/instructions/persona
  when the caller leaves them blank, records `presetId`, and every non-Main Bot records a
  user entry before its first save.
- `channel.js`: `bot-library` (read) and `delete-bot-library` (write) endpoints.
- `create-bot.js`: built-in entries ship with the bundle; the form fetches the user's
  entries from `bot-library`, applies name/role/text/skills/persona and can delete only
  those entries.

## How to run it

```sh
cd ds-bot
export DSH_HARNESS=/path/to/deepseek-harness CONTEXT_WINDOW=100000 CHECK_RATIO=0.45
sh dev/bench.sh g37a 3351 9351 reset
node dev/smoke.mjs g37a 3351
sh dev/bench.sh g37a 3351 9351 stop
```

The smoke covers: the Main Bot finds the Writer entry, creates 作家 with `preset`, leaves a
user entry; the library lists 17 built-ins plus the user's; the ask-then-create flow for a
kind the library lacks; and the user entries staying after their Bots are deleted.

## How to verify

- `DSH_HARNESS="$PWD/ds-bot/dev/harness" npm test` — `test/bot-library.test.js` covers the
  17 entries, the entry defaults and `presetId`, a Bot made from a user entry, restart
  persistence, the no-chat/no-folder rule, deletion of only user entries, and the
  `bot-library` endpoints.
- `node scripts/build-client.mjs --check` and `npm run lint`.
- Screenshots: `docs/design/screenshots/bot-library/` (light, dark, narrow) from the
  Create Bot form in Settings → 团队 → 新 Bot → 这个 Bot 做什么.

## Traps

- `create_bot` without an entry does not yet check for an answered `ask_user`; the prompt
  carries the rule and the host check follows separately (see the design note).
- The form sends the entry's skills, so a profile that does not serve a bundled Skill
  marks it Unavailable instead of failing the create; a user entry keeps the Skills
  already picked and names the unavailable ones.
- No bundled Skill covers bilingual translation, so the Translator entry has an empty
  `skills` list; the other six new entries each use one existing Skill.
- `instructions` is capped at `LIBRARY_INSTRUCTIONS_MAX` (20000, in `constants.js`); the
  create paths have no limit of their own, so `recordBot` cuts them and load cuts a
  longer saved one instead of dropping it.
- `assets` / persona shapes come from `characters.js`'s 15 picker shapes; entries reuse
  them and duplicate across similar jobs on purpose.

# Built-in professional Bot library: create on demand, keep every created Bot (2026-12-07)

Issue #188. This note covers slices A and B. Slice C (sync between devices) waits for
#177 and is not part of this note.

## What the owner decided (2026-12-07)

1. Anbot ships a built-in library of professional Bots, not only engineers: writing,
   proofreading, research, coding, testing, data analysis, translation, interface design,
   documentation, release, troubleshooting, and comparing and choosing tools.
2. The default names are plain profession or role names, not puns. The role label says
   the job in plain words.
3. A Main Bot creates on demand. When a job needs a Bot the team does not have: the
   library has one, the Main Bot creates it and tells the user; the library has none, the
   Main Bot asks the user first.
4. Every Bot that is created is kept in the library as the user's own entry, so the
   library grows with the team.
5. A professional Bot does not talk to the user directly; a question goes through its
   lead. That stays as designed.

## Entries are data

One file per entry: `ds-bot/presets/<id>.json`. The ten old engineering presets moved
here with their id, text and Skills unchanged; seven professions were added. Fields:

| Field | Meaning |
|---|---|
| `id` | Entry id; `create_bot` passes it as `preset` |
| `name` | Default Bot name (i18n key; the Chinese name is the default) |
| `role` | Role label under the name (i18n key) |
| `label` | Form category label (i18n key) |
| `summary` | One line for the Main Bot's library list |
| `avatar` | Persona shape from `characters.js` |
| `methods`, `skills`, `plugin`, `localAgent`, `model`, `effort`, `workspace`, `permission`, `acceptance`, `output` | The same editable guidance the old presets carried |

`src/shared/bot-library.js` loads the files and builds `instructions` from methods,
acceptance and output. `engineering-presets.js` still exports the ten engineering ones,
so old callers and tests read the same values. A Bot made from an entry records the id
as `presetId`; `preset` keeps its old meaning (a built-in preset that mounts recipes).

The user's entries live in `state.library`, keyed by a generated `user-…` id, with name,
role, instructions, skills, the built-in entry it came from (`presetId`) and the persona.
They never hold a chat, a memory or a working folder. They survive a restart, appear in
the form and in the Main Bot's list, can be used to create another Bot, and the user can
delete them; built-in entries cannot be deleted.

## The three-step rule

`prompt.js` tells every Main Bot: first check `list_bots` for a Bot that can take the
job; if none can, check `list_professional_bots`; when the library has an entry, create from it
with `create_bot` and `preset` and tell the user; when it has none, ask the user with
`ask_user` and create only after they answer. A Bot made from an entry needs no question.

The naming rule sits next to that: a new Bot gets a plain profession or role name, two to
five Chinese characters by default, no puns, jokes or English code names; its role label
says the job in plain words. The user's own form may name a Bot anything.

## Ask before creating a new kind

`create_bot` without a library entry is refused unless the Session already has an
answered `ask_user`. The host records a marker when the user answers a question card
(tapped or typed). A Bot made with `preset` never needs the marker.

**Status:** this check is not in this change; the tool accepts `preset` and the prompt
carries the rule. It follows separately so the behavior change lands with its own tests.

## Not in this change

- Slice C, sync through the unified data source, waits for #177.
- A market or a shared public library.
- What a professional Bot may do at runtime (#184 carries that).
- New avatars: entries reuse the personas Anbot already ships.
- Draft cards (#180): when a user approves a draft card, that counts as having asked
  them; the #180 line connects it once it lands.

## Change log

- 2026-12-07: first note; slices A and B.
- 2026-12-07: first review fixes; default name and role follow the interface language.

# Professional Bots as data: contract, capability packs, presets, evals (2026-11-29)

A professional Bot is configured today by writing prose into `instructions`. That text
cannot say what the Bot does not own, what it must receive before starting, what it hands
back, or how its work is judged. This note fixes the four layers that replace prose with
data, and the order they land in.

## The four layers

| Layer | What it is | Where it lives | Who may change it |
|---|---|---|---|
| **BotSpec** (job contract) | The job itself: `domain`, `notResponsible`, `inputs`, `deliverables`, `dod`, `escalation`, `stopRules`. Strings or lists of strings, capped per field. | `bot.spec` on the Bot record in `state.json` | The user; the Bot itself; a Main Bot for another Bot. Same rule as `instructions`. |
| **CapabilityPack** | A directory with `capability.json`, `SKILL.md` and `references/`, `scripts/`, `templates/`. Declares id, version, source, license, tools, permissions, requirements and eval refs. Mounted per Bot, loaded on demand. | `ds-bot/capabilities/<id>/` (S5) | The maintainer; the user mounts one per Bot. |
| **Preset** | A job preset: BotSpec + capability-pack refs + defaults (model, effort, permission, workspace) + version, maintainer, source, license. | `ds-bot/presets/<id>.json` (S8) | The maintainer. The user picks one and may override fields. |
| **EvalSet** | One preset's 20–50 real tasks, each with machine checks. | `ds-bot/dev/eval/presets/<id>.jsonl` (S10) | The maintainer. A model may not edit its own tasks or checks. |

Layer order is one way: a Preset references a BotSpec and packs; a Bot records the
preset id and version it was made from plus its own overrides. Changing a preset never
changes a Bot already built from it.

## How this meets what already exists

- **The ten engineering presets become data.** The presets hard-coded in
  `ds-bot/src/shared/engineering-presets.js` keep their current fields and wording; S8
  moves them into `presets/*.json` and the Create Bot form reads the directory. The form
  must look and behave the same before and after.
- **`bot-spec.js` keeps its meaning.** That file is the per-Session task spec
  (`objective`, `checklist`, `revision`), not a job contract. The new code is
  `bot-contract.js` for that reason, and it does not touch the task spec or its prompt.
- **Capability mounting keeps its three modes.** `capabilities.js` stays authoritative:
  `always` (`bot.capabilities`), `catalog` (`bot.packs`) and `off` (neither). A pack adds a
  validated unit for those lists; it does not add a second switch.
- **The eight prompt sections stay eight.** A Bot's contract enters the identity section,
  which already carries the Bot's role and instructions, and only the job-specific parts:
  domain, what it does not own, deliverables, definition of done, stop rules. `inputs` and
  `escalation` are stored and shown in the Bot's details but not injected until their
  behavior is decided. A Bot without a contract gets the byte-identical prompt it had.

## Hard constraints

- No second runtime, task system or memory. The contract is a field on the Bot record;
  evals run on the existing `dev/eval` checks.
- Capabilities only add. A pack never hides a tool, skill or MCP server a Bot already has.
- Until the tool-whitelist decision (#8), `tools` and `permissions` are declared and
  displayed only; nothing enforces them. `triggers` is not added at all.
- The contract is not a prompt override. It cannot contradict the team rules; it scopes
  one Bot's job.

## Slice order

1. **S4 (#4, this note):** BotSpec stored, validated, injected, editable, tested.
2. **S10 v0:** an EvalSet runner (`dev/eval/preset.mjs`) with a first backend set, run
   against the existing "后端" Bot. Measurement before more structure.
3. **S5 (#5a):** the capability-pack loader, its three refusals (duplicate id, missing
   file, path outside the pack) and its unit tests.
4. **S6 (#5b):** the `coding` pack.
5. **S8 (#6a):** the preset loader, with the ten existing presets migrated.
6. **S10 formal (#7):** the runner wired to presets, with 20–50 tasks per first job.
7. **S11:** a professional "后端" Bot that passes the gate: ≥15 of 20 machine checks, and
   no regression against its own earlier answers.

## Known limits

- A contract is advisory text in the prompt. It is not enforced by the host; evidence
  rules and typed hand-off checks remain the enforcement.
- `inputs` and `escalation` are stored now, unused by the prompt. Their behavior waits on
  the escalation decision (#9).
- The machine checks run allow-listed commands only (`dev/eval/checks.mjs` `checks.allow`).

## Change log

- 2026-12-07: the library as data and on-demand creation landed for #188; see
  [2026-12-07-builtin-bot-library.md](2026-12-07-builtin-bot-library.md). Sync (C) waits for #177.
- 2026-11-29: first note; S4 lands `bot.spec`, `bot-contract.js`, the prompt injection and
  the details editor.

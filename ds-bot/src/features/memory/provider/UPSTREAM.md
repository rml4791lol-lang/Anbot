# Upstream: dsh-auto-memory

Recorded here because Anbot takes this package as a **dependency** and maintains the
adaptation itself. If the parts Anbot uses are ever folded into this module as its own code,
the change is internal to `provider/` and `host/memory-auto.js`; the module's public entry
(`../host.js`) and the outward tool set (`bot_remember` / `bot_recall` / `bot_forget`) do
not move.

| | |
| --- | --- |
| package | `dsh-auto-memory` |
| version Anbot is written against | `1.13.0` |
| dependency range | `^1.13.0` (its own semver; not a pinned version) |
| license | MIT |
| source | https://github.com/AskTheWay/dsh-auto-memory |
| install size | 504,104 bytes unpacked (8 files; `lib/index.js` 246 KB, `lib/client.js` 220 KB) |
| runtime dependencies | `@deepseek-ai/schemastery`, `yaml` — no services, no embeddings |
| DSH peers | `dsh-agent`, `dsh-atomic-write`, `dsh-home-paths`, `dsh-llm`, `dsh-session`, `dsh-system-prompt`, `dsh-tools`, all `>=0.1.5-rc.2 <0.3.0` |

## What Anbot uses

1. The bundle it contributes at the profile level (`dsh.bundle.patch` → its own
   `cordis.patch.yml`, entry id `auto-memory`). Anbot never restates that row: the package
   supplies it, Anbot only lists the bundle in `app/src/profile.mjs`.
2. Its `memory_write` tool, called with the enclosing call's real execution context.
   Anbot fills `name`, `type`, `description` and `body`.
3. Its seven tool names, only so they can be hidden from every Bot
   (`memory_write`, `memory_read`, `memory_search`, `memory_delete`,
   `memory_delete_all`, `memory_prune`, `memory_list`).

## What Anbot does not use, and therefore does not maintain

The Markdown memory files, the `MEMORY.md` index, the file locking, the system-prompt
section the package injects, its client panel, its session memory modes. Anbot reads none of
it, so an upstream change to any of it is a version bump rather than Anbot work.

## Why the tools are suppressed rather than configured off

The package registers its seven tools from its own `apply()` and has no configuration that
turns them off: its only gate is a per-Session memory mode. So the suppression is on
Anbot's side, through the tool mask Anbot already applies to inherited global tools — see
`docs/agents` and `src/host/tools.js`'s `restrict({ deny })` path, the same one a
switched-off DSH or MCP plugin takes.

## The one remaining coupling

`PROVIDER_TOOLS`, `PROVIDER_WRITE_TOOL` and the `memory_write` argument names in
`../host/memory-auto.js` are the contract with upstream. An upstream release that renames a
tool or changes `memory_write`'s arguments needs those three places checked; nothing else in
Anbot names the package.

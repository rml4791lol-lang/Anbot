# Memory

What a Bot remembers, where each fact is kept, and the two switches that decide it. This
module owns Anbot's own memory — what a Bot carries from one conversation to the next, a
group's memory, and the team's — and it owns the only memory tools a Bot may call:
`bot_remember`, `bot_recall` and `bot_forget`.

## What it owns

- Anbot's memory store: one entry per line, per scope (a Bot, a group, the team), with the
  fixed sizes, the change log, the topics and the overflow into `earlier`.
- The three Bot tools, and who may write which scope.
- The memory panel and the memory library the user reads.
- **This file's subject:** the routing of a write between Anbot's memory and
  `dsh-auto-memory`, and the adapter that makes that provider invisible except where it
  is wanted. The review and the background tidy of Anbot's own memory live in the
  `memory-tidy` module.

## The two switches

Both are on the plugins page, both are read on every call, and neither is a second memory
tool set.

### `anbot:memory` — Anbot's memory, on by default

On, a Bot remembers, recalls and forgets, and the memory panel is there. Off, the
`bot_remember` / `bot_recall` / `bot_forget` tools are hidden from every Bot
(`toolPrefixes`), and the user's saved entries stay on disk untouched — the switch hides
the tools, it never deletes a memory.

### `anbot:memory-auto` — the session-memory provider, **off by default**

`dsh-auto-memory` (MIT) is a separate, persistent store of plain Markdown files, one file
per memory, with an index DSH injects into a Session's prompt. It is mounted at the profile
level as its own bundle, so DSH applies the package's own `cordis.patch.yml`; Anbot does
**not** restate its `insert` row anywhere, because a second row with the same id
(`auto-memory`) would be a duplicate entry.

- **Off (default).** Nothing is routed and nothing is read. Every write goes to Anbot's
  memory exactly as it did before this provider existed: same tool set (the `fact`
  argument is not even offered), same files, same bytes. The provider's prompt section
  renders nothing over an empty store, and its tools are masked, so switched off means
  invisible.
- **On.** A write that declares a kind of fact the provider keeps is written to the
  provider, and to nothing else. Anbot's own memory keeps the rest.

The switch is honoured for the profile that mounts the bundle. Turning it on takes effect on
the next start, because the provider's prompt section and tool registrations are mounted with
the profile — the same reason the bundle itself needs a restart to appear.

## The routing rule: one fact, one home

The two stores answer different questions, so they are not two copies of one store.

| kind of fact | what it is | home |
| --- | --- | --- |
| `identity` | who a Bot is, its role, its standing instructions | Anbot |
| `user` | who the user is, how they want work done, a correction | Anbot |
| `team` | what the team agreed: rosters, standing arrangements | Anbot |
| `group` | what one group chat agreed | Anbot |
| `work` | what is under way in one folder: goals, constraints, decisions | provider |
| `source` | an outside thing worth returning to: a reference project, a page, a file | provider |

The rule behind the table: **Anbot's memory is keyed by who may read it and follows a Bot
into every conversation and every folder; the provider is keyed by a working folder.** A
fact about a person, a Bot or an agreement is true everywhere, so it cannot live in a
folder's store. A fact about the work in one folder is noise anywhere else, so it cannot
live in the store every conversation reads.

The table is total (every kind has exactly one home) and disjoint (no kind has two), and the
home is decided by the kind of fact, never by who is writing it — so the same fact asked for
twice lands in the same place. The code is `host/memory-route.js`; the cases are in
`test/memory-auto.test.js`.

What follows from it:

- **One authoritative writer.** A Bot writes through `bot_remember` only. A declared kind
  the provider keeps is written to the provider; everything else, and every write with no
  declared kind, is written to Anbot's memory. No write reaches both stores.
- **No second outward tool set.** The provider registers seven model-facing tools
  (`memory_write`, `memory_read`, `memory_search`, `memory_delete`,
  `memory_delete_all`, `memory_prune`, `memory_list`). None of them ever appears in a
  Bot's tool table.
- **No silent second home.** With the switch off, a write that declares a kind the provider
  keeps is refused with a sentence the Bot can pass on; it is never quietly written into
  Anbot's memory instead, because that would give the fact a second home.

## How the provider's tools are suppressed

The package registers its seven tools from its own `apply()` and has no configuration that
turns them off: the only gate it has is a per-Session memory mode, which is per Session and
therefore not a switch Anbot can own. So the suppression is on Anbot's side, through the
mask Anbot already applies to inherited global tools — `agent.ctx.tools.restrict({ deny })`
in `src/host/tools.js`, the same path a switched-off DSH or MCP plugin takes. The memory
module supplies the prefix `memory_` through `rt.memoryDeniedPrefixes()`, so a tool the
provider adds later is hidden too.

The mask applies to every Bot whether the provider is on or off: the provider is mounted with
the profile either way, and a Bot must never see a second write surface.

A routed write is still made *through the provider's own `memory_write` tool*, resolved
from the tool registry without an Agent scope (a scoped lookup would read the masked name as
absent) and given the enclosing call's real execution context. That keeps the provider's
storage, index, locking and file format the provider's own — Anbot copies none of them — so
a provider upgrade is a version bump rather than a rewrite.

## When the provider is missing or does not match: fail closed

If `anbot:memory-auto` is on and a write is routed to the provider that cannot take it, the
write **fails closed** with a sentence naming the reason, and the Bot is told nothing was
saved. Anbot never falls back to writing that fact into its own memory. The three cases:

1. **Not installed.** `dsh-auto-memory` is not resolvable from the profile.
2. **Not a match for this DSH.** This one is not decided here. DSH's loader refuses a
   plugin whose requirements its own `evaluatePluginCompatibility`
   (`@deepseek-ai/dsh-app-boot`) does not meet — an own `engines.dsh` range alone,
   otherwise every `@deepseek-ai/dsh` or `@deepseek-ai/dsh-*` peer, prereleases
   included — and an unloadable plugin simply never reaches this adapter. A second copy of
   that rule here would be an opinion that can disagree with the real one, so this module
   asks only whether the package is present. For the record, the provider declares seven
   such peers (`dsh-agent`, `dsh-atomic-write`, `dsh-home-paths`, `dsh-llm`,
   `dsh-session`, `dsh-system-prompt`, `dsh-tools`), all `>=0.1.5-rc.2 <0.3.0`, so
   both `0.2.2-rc.5` and `0.2.3-alpha.4` satisfy it.
3. **Mounted but silent.** The package is there, but `memory_write` was never registered —
   the plugin failed to apply.

## Adapter and maintenance responsibility

**By the 2026-12-10 rule this is "引包 + 自写适配层" (take the package, write the adapter).**
`dsh-auto-memory` is a pure capability: no external service, no embeddings, a clear MIT
license, no heavy dependencies — so it is taken as a **dependency**, not as vendored code, and
Anbot writes and owns the adaptation. Per that rule, should the owner later decide to fold
the parts Anbot uses into this module as its own code, the change stays **internal to
`provider/` and `host/memory-auto.js`**: the module's public entry (`host.js`) and the
outward tool set (`bot_remember` / `bot_recall` / `bot_forget`) do not move.

The directory boundary says which half is which:

- `provider/` — **everything that names upstream.** `upstream.js` holds the package name, the
  version Anbot is written against (`1.13.0`), the dependency range (`^1.13.0`), the tool
  names, and the one tool Anbot calls. `provider/UPSTREAM.md` records the version, the
  license, the install size and exactly what Anbot uses and does not use. Nothing else in
  the module names the package.
- `host/` — **Anbot's own code.** `memory-route.js` is our routing rule,
  `memory-auto.js` is our adapter (it imports the names from `provider/`), and
  `memory.js` is Anbot's own memory.

Anbot maintains the adapter and the routing table; upstream does not. The provider is taken
at its own declared semver ranges (`^1.13.0` of `dsh-auto-memory`), never at a pinned
exact version, and it is added to the desktop app's dependencies and to the profile's bundle
list — both recorded in `app/package.json` and `app/src/profile.mjs`.

When the provider changes, these are the places to look, all in
`host/memory-auto.js`:

- `PROVIDER_TOOLS` — the tool names that must stay hidden.
- `PROVIDER_TOOL_PREFIX` — the mask prefix, which covers tools added later.
- `PROVIDER_WRITE_TOOL` and the arguments assembled in `writeFact` — the one call Anbot
  makes into the provider.

DSH compatibility is deliberately **not** re-implemented here: the loader's own
`evaluatePluginCompatibility` decides it, and an incompatible package never reaches this
module.

Nothing outside this module reads the provider, and nothing in it reads the provider's files,
so the provider's on-disk layout, index format and locking are not Anbot's to keep working.

**Install size.** The provider adds **504 KB** to the installation
(`npm` `dist.unpackedSize` 504,104 bytes; 8 files, `lib/index.js` 246 KB and
`lib/client.js` 220 KB). It counts against the packaged-size budget and is recorded in the
size ledger that this module's pull request reports to; the budget and its assertion stay with
the packaging line, not with this module.

## Where the pieces are

- `host/memory.js` — Anbot's own memory: the store, the three tools, the panel endpoints.
- `host/memory-route.js` — the table and `routeFact`; the routing rule, and nothing else.
- `host/memory-auto.js` — the provider adapter: the switch, `unmetDshRequirements`, the
  masked prefix, and `writeFact`.
- `host.js` / `client.js` — the public entries other modules import from.
- `client/` — the memory panel and the memory library.

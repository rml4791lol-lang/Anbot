// The upstream record: the only file in the memory module that names dsh-auto-memory and
// the contract Anbot takes from it. Everything outward of this file is Anbot's own code.
//
// dsh-auto-memory is taken as a **dependency**, not as vendored code: Anbot does not hold a
// copy of its source. This directory is the seam for the day that changes — to fold the
// parts Anbot uses into this module, the work happens here and in host/memory-auto.js, and
// the module's public entry (../host.js) does not move.
//
// Upstream: https://github.com/AskTheWay/dsh-auto-memory
// License:  MIT (see UPSTREAM.md beside this file)
export const UPSTREAM_PACKAGE = 'dsh-auto-memory'
/** The version Anbot is written and tested against; the dependency range allows newer ones. */
export const UPSTREAM_VERSION = '1.13.0'
/** The dependency range in app/package.json. Its own semver, not a pinned version. */
export const UPSTREAM_RANGE = '^1.13.0'

// What Anbot uses of the package, and nothing else:
//
// 1. The bundle it contributes at the profile level (\`dsh.bundle.patch\` → its own
//    \`cordis.patch.yml\`, entry id \`auto-memory\`). Anbot never restates that row.
// 2. Its \`memory_write\` tool, called with the enclosing call's execution context. The
//    arguments Anbot fills are \`name\`, \`type\`, \`description\`, \`body\`.
// 3. Its seven tool names, only so they can be hidden from every Bot.
//
// Everything else the package does — the Markdown files, the MEMORY.md index, the file
// locking, the prompt section, the panel — stays the package's own. Anbot reads none of it,
// so none of it is Anbot's to keep working.

/** The Anbot feature switch for the provider. Anbot's, not upstream's. */
export const PROVIDER_PACKAGE = UPSTREAM_PACKAGE
/** The provider's model-facing tools, all of which must stay out of a Bot's tool table. */
export const PROVIDER_TOOLS = Object.freeze([
  'memory_write',
  'memory_read',
  'memory_search',
  'memory_delete',
  'memory_delete_all',
  'memory_prune',
  'memory_list',
])
/** The provider tool a routed write is made through. */
export const PROVIDER_WRITE_TOOL = 'memory_write'
/** The prefix the tool mask denies, so a tool the provider adds later is hidden too. */
export const PROVIDER_TOOL_PREFIX = 'memory_'

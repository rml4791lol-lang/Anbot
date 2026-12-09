// The dsh-auto-memory adapter: the one place Anbot speaks to the session-memory provider.
//
// dsh-auto-memory (MIT, https://github.com/AskTheWay/dsh-auto-memory) is mounted at the
// profile level as its own bundle, so DSH applies the package's own cordis.patch.yml and
// nothing here restates its `insert` row: a second row with the same id would be a
// duplicate entry. What this module owns is everything between that mount and Anbot.
//
// 1. Its seven model-facing tools (`memory_write`, `memory_read`, `memory_search`,
//    `memory_delete`, `memory_delete_all`, `memory_prune`, `memory_list`) never reach a
//    Bot. The package registers them from its own `apply()` and has no config that turns
//    them off, so the suppression happens on Anbot's side, through the tool mask Anbot
//    already applies to inherited global tools (`agent.ctx.tools.restrict({ deny })`, the
//    same path a switched-off DSH or MCP plugin takes). One outward memory tool set
//    remains: `bot_remember` / `bot_recall` / `bot_forget`.
// 2. A write Anbot routes to the provider is made through the provider's own
//    `memory_write` tool, resolved from the tool registry and given the enclosing call's
//    real execution context. The tool stays the provider's: Anbot does not copy its
//    Markdown layout, its index rebuild or its locking, so a provider upgrade is a version
//    bump, not a rewrite. The lookup takes no Agent scope, because the mask makes the name
//    read as absent inside every Agent's scope.
// 3. While `anbot:memory-auto` is off (the default) nothing is routed and nothing is read,
//    so a Bot's memory behaves exactly as it did before this module existed. The provider's
//    prompt section renders nothing over an empty store, and its tools are masked either
//    way, so switched off means invisible.
// 4. When the switch is on but the provider is missing, does not match this DSH, or did not
//    register its tool, the routed write fails closed with a sentence the Bot can pass on.
//    It is never written into Anbot's own memory instead: one fact, one home.
//
// Maintained by Anbot, not upstream. When dsh-auto-memory changes, `PROVIDER_TOOLS`,
// `PROVIDER_PACKAGE` and the `memory_write` arguments assembled in `writeFact` are the
// places to look.
import { routeFact } from './memory-route.js'

// Everything that names upstream lives in ../provider/, so the day the used parts are
// folded into this module the outward entry does not move.
import { PROVIDER_PACKAGE, PROVIDER_TOOLS, PROVIDER_TOOL_PREFIX, PROVIDER_WRITE_TOOL } from '../provider/upstream.js'

export { PROVIDER_PACKAGE, PROVIDER_TOOLS, PROVIDER_TOOL_PREFIX, PROVIDER_WRITE_TOOL }

/** The Anbot feature switch for the provider. Anbot's, not upstream's; off unless turned on. */
export const AUTO_FEATURE_ID = 'anbot:memory-auto'

/**
 * Install the adapter. The host passes what the module may use and keeps the state; the
 * module reads the switch, asks about the provider, and routes a write.
 *
 * @param {{
 *   rt: any,
 *   ctx: any,
 *   resolveProvider?: () => Promise<{ manifest: object } | undefined>,
 * }} host
 */
export function installAutoMemory(host) {
  const { rt, ctx } = host
  // Off unless the switch says on. An unregistered feature reads as off here, so a missing
  // registry cannot turn the provider on.
  // Read the plugin registry itself: `rt.featureEnabled` answers "not false" for an id
  // nobody registered, which would turn this provider on wherever the registry is absent.
  const enabled = () => rt?.plugins?.featureEnabled?.(AUTO_FEATURE_ID) === true
  const resolveProvider = host.resolveProvider ?? (async () => undefined)
  // One resolve per install: the package and its requirements do not change while the
  // process runs, and a status read should not re-import it.
  let resolved
  const provider = () => {
    resolved ??= (async () => {
      try {
        const found = await resolveProvider()
        if (found === undefined) return { present: false, reason: `${PROVIDER_PACKAGE} is not installed` }
        // Whether the package suits this DSH is DSH's own decision, made by its loader
        // before a plugin is applied (dsh-app-boot's evaluatePluginCompatibility). Repeating
        // that rule here would be a second opinion that can disagree with the real one, so
        // the only question asked is whether the package is there at all.
        return { present: true, manifest: found.manifest }
      } catch (failure) {
        return { present: false, reason: `${PROVIDER_PACKAGE} could not be read: ${failure?.message ?? failure}` }
      }
    })()
    return resolved
  }

  // The provider's own write tool, looked up without an Agent scope: the mask denies the
  // name inside every Agent's scope, and a scoped lookup would then read it as absent.
  function writeTool() {
    try {
      const found = ctx?.tools?.executable?.(PROVIDER_WRITE_TOOL)
      return typeof found?.execute === 'function' ? found : undefined
    } catch {
      return undefined
    }
  }

  /** Whether a routed write can be made right now, and why not when it cannot. */
  async function status() {
    if (!enabled()) return { enabled: false, usable: false, reason: 'switched off' }
    const found = await provider()
    if (!found.present) return { enabled: true, usable: false, reason: found.reason }
    if (found.reason !== undefined) return { enabled: true, usable: false, reason: found.reason }
    return writeTool() === undefined
      ? { enabled: true, usable: false, reason: `${PROVIDER_PACKAGE} did not register ${PROVIDER_WRITE_TOOL}` }
      : { enabled: true, usable: true }
  }

  /**
   * Make the write Anbot routes to the provider, through the provider's own tool and the
   * enclosing call's execution context, so cancellation, the session and the working folder
   * are the real ones.
   * @param {{fact: string, exec: any, args: object}} request
   * @returns {Promise<string|undefined>} the provider's own sentence, or undefined when the
   *   fact belongs to Anbot's memory and the caller keeps its own path
   * @throws when the fact belongs to the provider and the write cannot be made
   */
  async function writeFact({ fact, exec, args }) {
    // No declared kind: the write keeps Anbot's own path, which is every write while the
    // provider is off and a Bot's habitual write while it is on.
    if (fact === undefined || fact === null || String(fact).trim() === '') return undefined
    const route = routeFact(fact, { autoEnabled: enabled() })
    // Anbot's own memory: the caller writes it, as it always has.
    if (route.home !== 'auto') return undefined
    const ready = await status()
    if (!ready.usable) throw new Error(`${route.autoType} facts are kept by session memory, which is not usable: ${ready.reason}. Nothing was saved.`)
    const tool = writeTool()
    const value = await tool.execute({
      name: args?.name,
      type: route.autoType,
      description: args?.text,
      body: args?.text,
      ...(args?.replace === undefined ? {} : { replace: args.replace }),
    }, exec)
    return (typeof value === 'string' ? value : value?.text) ?? 'Saved to session memory.'
  }

  /** The tool prefixes a Bot's tool table must never show. */
  const deniedPrefixes = () => [PROVIDER_TOOL_PREFIX]

  return { AUTO_FEATURE_ID, enabled, status, writeFact, deniedPrefixes, provider }
}

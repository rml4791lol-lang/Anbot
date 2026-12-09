// The engines a local agent can run on. Each entry names its route, its display
// name, how it starts, and which driver speaks its protocol: 'acp' (Agent
// Client Protocol over stdio), 'codex' (the Codex app-server JSON-RPC), or
// 'claude' (Claude Code's stream-json).
import { win32 } from 'node:path'
import { formatModelLine, parseModelLine } from '../../../../shared/model-lines.js'
import { isHostOwnedEnv } from './discover.js'

export const KINDS = ['acp', 'codex', 'claude']
export const confirmsPromptStop = kind => KINDS.includes(kind)

// `args` run verbatim (no shell). `env` merges over the sanitized environment.
// `signedIn` checks a CLI status command, a credential file (in the home
// directory or the per-user app data folder), or a Keychain item (see probeSignIn).
// Local-agent routes live under their own prefix. Before it they shared the
// provider namespace, so a CLI named like a provider DSH or another plugin
// ships (`opencode`) took that provider's name and the LLM service failed to
// load with a duplicate adapter.
export const ROUTE_PREFIX = 'local-'

// What the protocol driver can carry for every engine of that kind. These are
// driver facts, not claims about a particular CLI version: token usage is parsed
// when the CLI reports it, child Sessions are not exposed by any current driver,
// and plan quota needs an engine-specific probe that does not exist yet.
const CAPABILITIES = {
  acp: Object.freeze({ structuredEvents: true, approvals: true, tokenUsage: true, resume: true, subagentSessions: false, planQuota: false }),
  codex: Object.freeze({ structuredEvents: true, approvals: true, tokenUsage: true, resume: true, subagentSessions: false, planQuota: false }),
  claude: Object.freeze({ structuredEvents: true, approvals: true, tokenUsage: true, resume: true, subagentSessions: false, planQuota: false }),
}

const QODER_CN_COMMANDS = ['qoderclicn', 'qodercn', 'qoder-cn']
const QODER_CN_SIGN_IN = { file: ['.qoder-cn', '.auth', 'user'] }

const CLIS = {
  'devin-cli': {
    name: 'Devin CLI', kind: 'acp', command: 'devin', args: ['acp'], version: ['--version'], signIn: 'devin auth login',
    // `devin auth status` fetches remote team settings and can time out offline;
    // `devin auth logout` deletes credentials.toml, which requires top-level `windsurf_api_key`.
    signedIn: {
      args: ['auth', 'status'],
      fallback: {
        platformFile: {
          win32: { env: 'APPDATA', base: ['AppData', 'Roaming'], path: ['devin', 'credentials.toml'] },
          default: { env: 'XDG_DATA_HOME', base: ['.local', 'share'], path: ['devin', 'credentials.toml'] },
          tomlStrings: ['windsurf_api_key'],
        },
      },
    },
  },
  // `persona` names the model persona a Bot on this engine shows (design §7): the id of an
  // approved live persona in assets/personas/manifest.json. `startGrade` is its declared start.
  'claude-code': { name: 'Claude Code', kind: 'claude', command: 'claude', args: [], version: ['--version'], signIn: 'claude', signedIn: { args: ['auth', 'status'], format: 'claude-auth-json', fallback: { file: ['.claude', '.credentials.json'] } }, startGrade: 'B', persona: 'claude' },
  'codex-cli': { name: 'Codex CLI', kind: 'codex', command: 'codex', args: ['app-server', '--listen', 'stdio://'], version: ['--version'], signIn: 'codex login', signedIn: { args: ['login', 'status'] }, startGrade: 'B', persona: 'gpt' },
  'cursor-cli': {
    name: 'Cursor CLI', kind: 'acp', command: 'cursor-agent', args: ['acp'], version: ['--version'], signIn: 'cursor-agent login',
    // `cursor-agent status` validates over the network and requires either both OAuth
    // tokens (access + refresh) or an API key; fall back to macOS Keychain metadata
    // or auth.json with the same contract if the status call is inconclusive.
    signedIn: {
      args: ['status'],
      fallback: {
        macKeychain: { services: ['cursor-access-token', 'cursor-refresh-token'], account: 'cursor-user' },
        fallback: {
          macKeychain: { service: 'cursor-api-key', account: 'cursor-user' },
          fallback: {
            platformFile: {
              darwin: { path: ['.cursor', 'auth.json'] },
              win32: { env: 'APPDATA', base: ['AppData', 'Roaming'], path: ['Cursor', 'auth.json'] },
              default: { env: 'XDG_CONFIG_HOME', base: ['.config'], path: ['cursor', 'auth.json'] },
              stringGroups: [[['accessToken'], ['refreshToken']], [['apiKey']]],
            },
          },
        },
      },
    },
  },
  'copilot-cli': { name: 'GitHub Copilot', kind: 'acp', command: 'copilot', args: ['--acp'], version: ['--version'], signIn: 'copilot' },
  'gemini-cli': { name: 'Gemini CLI', kind: 'acp', command: 'gemini', args: ['--acp'], version: ['--version'], signIn: 'gemini', signedIn: { file: ['.gemini', 'oauth_creds.json'] }, persona: 'gemini' },
  'antigravity': {
    name: 'Antigravity', kind: 'acp', command: 'agy', args: ['acp'], version: ['--version'], signIn: 'agy acp --login',
    signedIn: { macKeychain: { service: 'gemini', account: 'antigravity' } },
    cwdPerProcess: true,
    modes: {
      'read-only': ['default'],
      'workspace-write': ['accept-edits'],
      'danger-full-access': ['auto'],
    },
  },
  'opencode': { name: 'OpenCode', kind: 'acp', command: 'opencode', args: ['acp'], version: ['--version'], signIn: 'opencode auth login' },
  'cline': { name: 'Cline', kind: 'acp', command: 'cline', args: ['--acp'], version: ['--version'], signIn: 'cline auth', env: { CLINE_SESSION_BACKEND_MODE: 'local' } },
  'kilo': { name: 'Kilo CLI', kind: 'acp', command: 'kilo', commands: ['kilo', 'kilocode'], args: ['acp'], version: ['--version'], signIn: 'kilo auth' },
  'goose': { name: 'Goose', kind: 'acp', command: 'goose', args: ['acp'], version: ['--version'], signIn: 'goose configure' },
  'grok-cli': { name: 'Grok CLI', kind: 'acp', command: 'grok', args: ['agent', 'stdio'], version: ['--version'], signIn: 'grok' },
  'kimi-cli': { name: 'Kimi CLI', kind: 'acp', command: 'kimi', args: ['acp'], version: ['--version'], signIn: 'kimi login', persona: 'kimi' },
  'qwen-code': { name: 'Qwen Code', kind: 'acp', command: 'qwen', args: ['--acp'], version: ['--version'], signIn: 'qwen', signedIn: { file: ['.qwen', 'oauth_creds.json'] }, persona: 'qwen' },
  'codebuddy': {
    name: 'CodeBuddy Code', kind: 'acp', command: 'codebuddy', commands: ['codebuddy', 'codebuddy-code'], args: ['--acp'], version: ['--version'], signIn: 'codebuddy',
    // CodeBuddy has no status command. Its OAuth session file stays in place
    // until logout renames it and leaves a `.logged-out` marker beside it; it
    // only accepts a file with a token and an account (the values may be encrypted).
    signedIn: { appDataFile: { path: ['CodeBuddyExtension', 'Data', 'Public', 'auth', 'Tencent-Cloud.coding-copilot.info'], loggedOut: '.logged-out', has: [['auth', 'accessToken'], ['account']] } },
  },
  'qoder': {
    name: 'Qoder CLI', kind: 'acp', command: 'qodercli', commands: ['qodercli', 'qoder', ...QODER_CN_COMMANDS], args: ['--acp'], version: ['--version'], signIn: 'qodercli',
    signInBy: Object.fromEntries(QODER_CN_COMMANDS.map(command => [command, 'qoderclicn'])),
    signedInBy: Object.fromEntries(QODER_CN_COMMANDS.map(command => [command, QODER_CN_SIGN_IN])),
  },
  'minimax-code': { name: 'MiniMax Code', kind: 'acp', command: 'mcode', args: ['acp'], version: ['--version'], signIn: 'mcode' },
  'glm-cli': { name: 'GLM Agent', kind: 'acp', command: 'glm-acp-agent', args: [], version: ['--version'], signIn: 'glm-acp-agent --setup', persona: 'glm' },
  'kiro-cli': { name: 'Kiro CLI', kind: 'acp', command: 'kiro-cli', args: ['acp'], version: ['--version'], signIn: 'kiro-cli login' },
  'factory-droid': { name: 'Factory Droid', kind: 'acp', command: 'droid', args: ['exec', '--output-format', 'acp-daemon'], version: ['--version'], signIn: 'droid' },
  'auggie': { name: 'Auggie CLI', kind: 'acp', command: 'auggie', args: ['--acp'], version: ['--version'], signIn: 'auggie login' },
  'mistral-vibe': { name: 'Mistral Vibe', kind: 'acp', command: 'vibe-acp', args: [], version: ['--version'], signIn: 'vibe' },
  'junie': { name: 'Junie', kind: 'acp', command: 'junie', args: ['--acp=true'], version: ['--version'], signIn: 'junie' },
  'iflow': { name: 'iFlow CLI', kind: 'acp', command: 'iflow', args: ['--experimental-acp'], version: ['--version'], signIn: 'iflow' },
}

// route -> engine, e.g. 'local-codex-cli'. `id` is the CLI's name without the prefix.
export const ENGINES = Object.fromEntries(Object.entries(CLIS).map(([id, spec]) => [`${ROUTE_PREFIX}${id}`, {
  ...spec,
  id,
  capabilities: Object.freeze({
    ...CAPABILITIES[spec.kind],
    versionProbe: spec.version !== undefined,
    signInProbe: spec.signedIn !== undefined,
  }),
}]))

const executableCommand = path => typeof path === 'string' ? win32.basename(path).replace(/\.(cmd|exe|bat|com)$/i, '') : undefined

// An engine found under another product's command (Qoder CN) signs in through that command.
export const signInFor = (spec, path) => spec?.signInBy?.[executableCommand(path)] ?? spec?.signIn
export const signedInFor = (spec, path) => spec?.signedInBy?.[executableCommand(path)] ?? spec?.signedIn

export const CUSTOM_PREFIX = `${ROUTE_PREFIX}acp-`

// LEGACY: the route a ref saved before the prefix names, or undefined when its
// provider was never a local-agent route. Some of those names are also provider
// ids DSH or another plugin ships, so an old `<name>/...` ref is ambiguous: the
// caller decides on evidence. `qoder` is one too — dsh-connect-qoder registers a
// provider called `qoder` for the same models the Qoder CLI offers. `antigravity`
// is one too — dsh-llm-antigravity-acp registers a provider called `antigravity`
// for the same models the Antigravity CLI offers.
const OLD_CUSTOM_PREFIX = 'acp-'
export const AMBIGUOUS_OLD_ROUTES = new Set(['opencode', 'qoder', 'antigravity'])
export const legacyRoute = (provider) => {
  if (typeof provider !== 'string') return undefined
  if (CLIS[provider] !== undefined) return `${ROUTE_PREFIX}${provider}`
  if (provider.startsWith(OLD_CUSTOM_PREFIX)) return `${ROUTE_PREFIX}${provider}`
  return undefined
}

// A custom ACP agent's route id from its list position (stable across edits).
export const customRoute = (id) => `${CUSTOM_PREFIX}${id}`

function baseSpec(route, custom = []) {
  if (ENGINES[route] !== undefined) return ENGINES[route]
  if (route.startsWith(CUSTOM_PREFIX)) {
    const entry = custom.find(agent => agent.id === route.slice(CUSTOM_PREFIX.length))
    if (entry !== undefined) {
      return {
        name: entry.name,
        kind: 'acp',
        command: entry.command,
        args: entry.args ?? [],
        custom: true,
        capabilities: Object.freeze({ ...CAPABILITIES.acp, versionProbe: false, signInProbe: false }),
      }
    }
  }
  return undefined
}

// What the user changed about one agent: the command it starts, its arguments
// (which replace the default ones, not add to them), extra environment, and the
// models it serves without listing them itself. An absent key keeps the default,
// so a later release that changes a default still applies to an edited agent.
export function applyOverride(spec, patch) {
  if (patch === undefined || spec === undefined) return spec
  const env = Object.keys(patch.env ?? {}).length === 0 ? undefined : { ...spec.env, ...patch.env }
  return {
    ...spec,
    // An engine that looks its command up by a list of names (kilo ships as kilo
    // and kilocode) takes the user's command alone: they meant that one binary.
    ...(patch.command ? { command: patch.command, ...(spec.commands === undefined ? {} : { commands: [patch.command] }) } : {}),
    ...(patch.args ? { args: patch.args } : {}),
    ...(env ? { env } : {}),
    ...(patch.models ? { models: patch.models } : {}),
    ...(patch.isolateMcp === true ? { isolateMcp: true } : {}),
    overridden: true,
  }
}

export function engineOf(route, custom = [], overrides = {}) {
  const spec = baseSpec(route, custom)
  return spec === undefined ? undefined : applyOverride(spec, overrides[route])
}

// A stored secret named in an agent's environment, as `$DSH_SECRET_<NAME>`. The
// host fills it in when it starts the agent, so a token never sits in the team file.
export const SECRET_REF = /^\$(?:env:)?(?:DSH_SECRET_)?([A-Z][A-Z0-9_]{0,63})$/u
export const secretNameOf = value => SECRET_REF.exec(String(value ?? ''))?.[1]

// Whether an agent's own environment names stored secrets: such an agent serves
// one Bot at a time, since a process holds one environment.
export const hasSecretRefs = spec => Object.values(spec?.env ?? {}).some(value => secretNameOf(value) !== undefined)

export const isLocalAgentRoute = route => typeof route === 'string' && (ENGINES[route] !== undefined || route.startsWith(CUSTOM_PREFIX))

// A custom agent the user typed: a bare command name, an absolute path or
// ~/path; args without NUL or newlines (they would smuggle extra arguments).
export function validateCustom({ name, command, args }) {
  const clean = {
    name: String(name ?? '').trim().slice(0, 40),
    command: String(command ?? '').trim(),
    args: (Array.isArray(args) ? args : String(args ?? '').split(' ')).map(arg => String(arg).trim()).filter(Boolean),
  }
  if (clean.name === '') throw new Error('Name is required')
  if (clean.command === '' || /[\s]/.test(clean.command) || !(clean.command.startsWith('/') || clean.command.startsWith('~/') || /^[A-Za-z]:[\\/]/.test(clean.command) || /^[\w.-]+$/.test(clean.command))) {
    throw new Error('Command must be a program name, an absolute path, or a ~/path')
  }
  if (clean.args.some(arg => arg.includes('\0') || /[\r\n]/.test(arg))) throw new Error('Arguments must not contain newlines')
  return clean
}

// A model the user typed for an agent: one line per model, in the syntax
// src/shared/model-lines.js owns, so the page and the host agree byte for byte.
// A bare id is enough; the rest is what the CLI cannot tell us on its own.
export { formatModelLine, parseModelLine } from '../../../../shared/model-lines.js'

export function validateModels(raw) {
  const list = Array.isArray(raw) ? raw : String(raw ?? '').split('\n')
  const seen = new Set()
  const models = []
  for (const entry of list.slice(0, 200)) {
    const model = typeof entry === 'string' ? parseModelLine(entry) : parseModelLine(formatModelLine(entry ?? {}))
    if (model === undefined || seen.has(model.id)) continue
    seen.add(model.id)
    models.push(model)
  }
  return models
}

// What a user may change about any agent, built in or added. `env` values may name
// a stored secret as `$DSH_SECRET_<NAME>`, which the host fills in when it starts
// the agent, so a token never sits in the team file.
const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/

export function validateOverride({ command, args, env, models, isolateMcp } = {}) {
  const clean = {}
  if (command !== undefined) {
    const text = String(command).trim()
    if (text !== '' && (/[\s]/.test(text) || !(text.startsWith('/') || text.startsWith('~/') || /^[A-Za-z]:[\\/]/.test(text) || /^[\w.-]+$/.test(text)))) {
      throw new Error('Command must be a program name, an absolute path, or a ~/path')
    }
    clean.command = text
  }
  if (args !== undefined) {
    const list = (Array.isArray(args) ? args : String(args).split(' ')).map(arg => String(arg).trim()).filter(Boolean)
    if (list.some(arg => arg.includes('\0') || /[\r\n]/.test(arg))) throw new Error('Arguments must not contain newlines')
    clean.args = list
  }
  if (env !== undefined) {
    const map = {}
    for (const [key, value] of Object.entries(env ?? {})) {
      if (!ENV_KEY.test(key)) throw new Error(`${key} is not an environment variable name`)
      // A variable the host strips or sets itself would either bring back a key the
      // CLI must not see or move where the CLI is found.
      if (isHostOwnedEnv(key)) throw new Error(`${key} is reserved by Anbot`)
      map[key] = String(value ?? '')
    }
    clean.env = map
  }
  if (models !== undefined) clean.models = validateModels(models)
  if (isolateMcp !== undefined) clean.isolateMcp = isolateMcp === true
  return clean
}

// The permission preset DS Bot gives the Bot, mapped to each driver's mode.
// An ACP agent that lists its modes gets one of them or none: an agent with no
// matching mode keeps its own (see acp.js).
export const MODES = {
  'read-only': { acp: ['ask', 'plan', 'read-only', 'readonly'], claude: 'plan', codex: 'read-only' },
  'workspace-write': { acp: ['accept-edits', 'accept_edits', 'acceptEdits'], claude: 'acceptEdits', codex: 'workspace-write' },
  'danger-full-access': { acp: ['bypass', 'bypassPermissions', 'bypass-permissions', 'yolo', 'full-access', 'auto-approve'], claude: 'bypassPermissions', codex: 'danger-full-access' },
}
export const acpMode = (preset, advertised, modes) => {
  const wanted = modes?.[preset] ?? MODES[preset]?.acp ?? []
  const ids = (advertised ?? []).map(option => option.id ?? option.value ?? option)
  return ids.length === 0 ? wanted[0] : wanted.find(id => ids.includes(id))
}
// Codex and Claude take a fixed mode; an ACP engine maps the preset itself once
// its session lists the modes (acpMode).
export const cliMode = (kind, preset) => (kind === 'acp' ? undefined : MODES[preset]?.[kind])

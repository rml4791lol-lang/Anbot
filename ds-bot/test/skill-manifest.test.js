import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { fakeContext } from './fake-ctx.js'
import { PROVIDER_SKILLS } from '../src/features/skills/host/skill-manifest.js'
import * as manualSkills from '../src/features/skills/host/manual-skills.js'
import * as maintenanceSkills from '../src/features/skills/host/maintenance-skills.js'
import * as officeSkills from '../src/features/skills/host/office-skills.js'
import * as goalSkills from '../src/features/skills/host/goal-skills.js'
import * as overviewSkills from '../src/features/skills/host/overview-skills.js'
import * as leadSkills from '../src/features/skills/host/lead-skills.js'
import { botLibrary } from '../src/shared/bot-library.js'

const HOST = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'features', 'skills', 'host')
const MODULES = {
  'ds-bot-manual': manualSkills,
  'ds-bot-maintenance': maintenanceSkills,
  'ds-bot-office': officeSkills,
  'ds-bot-goal': goalSkills,
  'anbot-engineering': goalSkills,
  'anbot-overview': overviewSkills,
  'anbot-leading': leadSkills,
}

// Every provider the plugin registers, installed the way the host does it. A lead's
// provider answers only for a lead, so the runtime here is one.
function served() {
  const providers = []
  const rt = {
    ctx: {
      inject: (deps, callback) => callback({ skills: { registerProvider: factory => providers.push(factory()) } }),
    },
    isLead: () => true,
    selfOf: () => 'bot',
    skillCatalogView: () => [],
    state: { bots: {} },
    teamTools: [],
    warn() {},
  }
  for (const module of new Set(Object.values(MODULES))) module.install(rt)
  return providers
}

const scope = { scope: { session: { id: 'session' } } }

async function servedNames() {
  const names = new Map()
  for (const provider of served()) {
    const listed = await provider.list(scope)
    names.set(provider.name, listed.map(item => item.name).sort())
  }
  return names
}

test('the skills the plugin serves are exactly the manifest', async () => {
  const names = await servedNames()
  assert.deepEqual([...names.keys()].sort(), Object.keys(PROVIDER_SKILLS).sort(), 'every registered provider has a manifest row')
  for (const [provider, expected] of Object.entries(PROVIDER_SKILLS)) {
    assert.deepEqual(names.get(provider), [...expected.names].sort(), `${provider} serves exactly its manifest names`)
  }
})

test('every skill directory is served, and every manifest name has one', async () => {
  for (const [provider, row] of Object.entries(PROVIDER_SKILLS)) {
    const root = join(HOST, row.dir)
    const directories = readdirSync(root).filter(name => statSync(join(root, name)).isDirectory()).sort()
    const manifest = Object.entries(PROVIDER_SKILLS)
      .filter(([, other]) => other.dir === row.dir)
      .flatMap(([, other]) => other.names)
      .sort()
    // A directory no row names is a skill the profile never serves; a row naming no
    // directory is a provider that throws or serves a name nothing can load.
    assert.deepEqual(manifest, [...new Set(manifest)], `no skill is listed twice in ${row.dir}`)
    assert.deepEqual(manifest, directories, `${row.dir} holds exactly the served skills (${provider})`)
    for (const name of row.names) {
      assert.ok(existsSync(join(root, name, 'SKILL.md')), `${name} has a SKILL.md in ${row.dir}`)
    }
  }
})

test('every served skill loads, and its frontmatter names it', async () => {
  for (const provider of served()) {
    for (const item of await provider.list(scope)) {
      const loaded = await provider.get(item, scope)
      assert.ok(loaded, `${provider.name} loads ${item.name}`)
      assert.equal(typeof loaded.content, 'string')
      assert.ok(loaded.content.trim().length > 0, `${item.name} carries instructions`)
      const locator = loaded.locator ?? item.locator
      assert.equal(typeof locator, 'string', `${item.name} has a locator`)
      assert.match(readFileSync(locator, 'utf8'), new RegExp(`^name:\\s*${item.name}$`, 'm'), `${item.name}/SKILL.md names itself`)
    }
  }
})

test('a provider answers get with a promise, so the skill tool can load it', async () => {
  // DSH awaits the answer: a plain object reaches the skill tool as
  // "promise.then is not a function" and that skill cannot be loaded at all.
  for (const provider of served()) {
    for (const item of await provider.list(scope)) {
      const answer = provider.get(item, scope)
      assert.equal(typeof answer?.then, 'function', `${provider.name} answers get for ${item.name} with a promise`)
      await answer
    }
  }
})

test('every skill a professional preset recommends is served', async () => {
  const allowed = new Set(Object.values(PROVIDER_SKILLS).flatMap(row => row.names))
  for (const preset of botLibrary) {
    for (const skill of preset.skills ?? []) {
      assert.ok(allowed.has(skill.name), `${preset.id} recommends ${skill.name}, which the profile serves`)
    }
  }
})

test('a workflow prompt names only skills the profile serves', async () => {
  const installed = fakeContext()
  const rt = {
    ctx: installed,
    state: { bots: { bot: { id: 'bot', name: 'Bot' } } },
    teamTools: [],
    chatOwners: new Map([['chat', 'bot']]),
    groupOwners: new Map(),
    taskOwners: new Map(),
    botOf: id => (id === 'bot' ? { id: 'bot', name: 'Bot' } : undefined),
    chatOf: () => 'chat',
    selfOf: id => rt.chatOwners.get(id),
    isBotSession: id => rt.chatOwners.has(id),
    isLocalAgentSession: () => false,
    localAgentOf: () => undefined,
    load: async () => {},
    save: async () => {},
    warn() {},
  }
  installed.tools.get = name => (name === 'workflow' ? { name: 'workflow' } : undefined)
  const { install } = await import('../src/features/workflow/host/workflow-runs.js')
  install(rt)
  const segment = installed.sections.get('bot-workflow')
  assert.ok(segment, 'the workflow segment is registered for a model Bot')
  // A sentence that tells the model to load a skill it cannot load is worse than none.
  const named = [...segment.text({ agent: { id: 'chat' } }).matchAll(/Load the `([^`]+)` skill/gu)].map(match => match[1])
  const allowed = new Set(Object.values(PROVIDER_SKILLS).flatMap(row => row.names))
  for (const name of named) assert.ok(allowed.has(name), `the workflow prompt names ${name}, which the profile serves`)
})

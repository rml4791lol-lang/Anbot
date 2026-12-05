import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { entryListSchema } from '@deepseek-ai/cordis-plugin-include'
import { dump, load } from 'js-yaml'
import { createRuntime } from '../index.js'
import { fakeContext } from './fake-ctx.js'
import { removeHome } from './tmp-home.mjs'

const ENGINE = 'ds-bot/workflow-engine'
const BASE_ENGINE = '@deepseek-ai/dsh-workflow-ptc'
const SWITCHES = ['journal', 'resume', 'escalate', 'holes', 'world', 'report', 'budget']

const engineRow = () => ({ id: 'workflow-engine', name: ENGINE, config: Object.fromEntries(SWITCHES.map(name => [name, false])) })
const baseEngineRow = (provider = 'spawn') => ({ id: 'workflow-ptc', name: BASE_ENGINE, config: { provider } })

const dumpPlugins = plugins => dump(plugins, { schema: entryListSchema, noRefs: true, lineWidth: -1 })
const hashOf = plugins => createHash('sha256').update(dumpPlugins(plugins)).digest('hex')

function standardRows({ engine = false, provider = 'spawn', extra = [] } = {}) {
  return [
    { id: 'persona', name: '@deepseek-ai/dsh-persona' },
    { id: 'tool-fs', name: '@deepseek-ai/dsh-tool-fs' },
    {
      id: 'delegation', name: 'cordis:group', group: true, isolate: { workflowEngine: true },
      config: [
        { id: 'tool-subagent', name: '@deepseek-ai/dsh-tool-subagent' },
        engine ? engineRow(provider) : baseEngineRow(provider),
        { id: 'tool-workflow', name: '@deepseek-ai/dsh-tool-workflow' },
      ],
    },
    ...extra,
  ]
}

function otherRows(extra = []) {
  return [{ id: 'persona', name: '@deepseek-ai/dsh-persona' }, ...extra]
}

const documentsOf = rows => ({ standard: dumpPlugins(rows.standard), ptc: dumpPlugins(rows.ptc ?? otherRows()) })

function makeRegistry(documents, { failOn } = {}) {
  const active = new Map()
  return {
    active,
    documents,
    list: async () => [{ id: 'standard' }, { id: 'ptc' }, { id: 'cordis' }, ...active.values()].map(item => ({ id: item.id })),
    readDocument: async base => ({ content: documents[base] }),
    register: async definition => {
      if (failOn !== undefined && definition.plugins.some(row => failOn(row))) throw new Error('DSH could not load the Bot preset')
      active.set(definition.id, { id: definition.id, plugins: definition.plugins })
      return () => active.delete(definition.id)
    },
  }
}

function open(home, documents, options) {
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const registry = makeRegistry(documents, options)
  const ctx = fakeContext({ services: { agentPresets: registry } })
  Object.assign(ctx, {
    workspaceRegistry: {
      get: id => (id === 'w1' ? { id } : undefined),
      resolveByPath: async () => undefined,
      create: async path => ({ id: 'w1', path }),
      archiveSession: async () => {},
    },
    sessionController: { create: async () => ({ sessionId: 'new' }), resolveAgent: async id => ({ agent: { id, session: { id } } }) },
    sessionTitle: { rename: async () => {} },
  })
  const rt = createRuntime(ctx, { home, github: false, diagnosticsFile: false })
  return {
    rt,
    registry,
    async close() {
      await ctx.dispose()
      if (previous === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previous
    },
  }
}

const copyFile = (home, binding) => join(home, 'preset-copies', `${binding.id}.yml`)
const readCopyFile = (home, binding) => load(readFileSync(copyFile(home, binding), 'utf8'), { schema: entryListSchema })
const engineNames = plugins => delegationRows(plugins).filter(row => row.name === ENGINE || row.name === BASE_ENGINE).map(row => row.name)
const delegationRows = plugins => plugins.find(row => row?.group === true && row?.id === 'delegation').config

function writeEngineRecord(home, record) {
  mkdirSync(join(home, 'profiles'), { recursive: true })
  writeFileSync(join(home, 'profiles', 'engine-row.yml'), dump(record, { schema: entryListSchema, noRefs: true, lineWidth: -1 }), 'utf8')
}

test('a copy made with the engine off opens with exactly the engine row after the switch is on', async () => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-preset-copies-'))
  try {
    const off = open(home, documentsOf({ standard: standardRows({ engine: false }) }))
    const binding = await off.rt.createBotPreset('standard')
    assert.match(binding.id, /^anbot-preset-/u)
    assert.deepEqual({ ...binding }, { id: binding.id, base: 'standard' })
    const copy = readCopyFile(home, binding)
    assert.equal(copy.plugins.some(row => row.name === BASE_ENGINE), false)
    assert.equal(engineNames(copy.plugins).length, 0)
    await off.close()

    const on = open(home, documentsOf({ standard: standardRows({ engine: true }) }))
    await on.rt.ensureBotPreset(binding)
    const plugins = on.registry.active.get(binding.id).plugins
    assert.deepEqual(engineNames(plugins), [ENGINE])
    assert.deepEqual(delegationRows(plugins).find(row => row.name === ENGINE).config, engineRow().config)
    assert.equal(on.rt.botPresetNotice(binding.id), undefined)
    // The engine-only change rewrote the copy's revision to the new baseline.
    assert.equal(readCopyFile(home, binding).revision, hashOf(standardRows({ engine: true })))
    await on.close()
  } finally { removeHome(home) }
})

test('a copy made with the engine on opens with exactly the base engine row after the switch is off', async () => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-preset-copies-'))
  try {
    const on = open(home, documentsOf({ standard: standardRows({ engine: true }) }))
    const binding = await on.rt.createBotPreset('standard')
    assert.equal(readCopyFile(home, binding).plugins.some(row => row.name === ENGINE), false)
    await on.close()

    const off = open(home, documentsOf({ standard: standardRows({ engine: false }) }))
    await off.rt.ensureBotPreset(binding)
    const plugins = off.registry.active.get(binding.id).plugins
    assert.deepEqual(engineNames(plugins), [BASE_ENGINE])
    assert.equal(off.rt.botPresetNotice(binding.id), undefined)
    await off.close()
  } finally { removeHome(home) }
})

test('an old hash-only copy migrates when only the engine row was swapped', async () => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-preset-copies-'))
  try {
    const before = standardRows({ engine: false })
    const binding = { id: 'anbot-preset-legacy', base: 'standard', revision: hashOf(before) }
    writeEngineRecord(home, { base: 'standard', group: 'delegation', index: 1, row: baseEngineRow() })

    const on = open(home, documentsOf({ standard: standardRows({ engine: true }) }))
    await on.rt.ensureBotPreset(binding)
    const plugins = on.registry.active.get(binding.id).plugins
    assert.deepEqual(engineNames(plugins), [ENGINE])
    assert.equal(existsSync(copyFile(home, binding)), true)
    const copy = readCopyFile(home, binding)
    assert.equal(copy.base, 'standard')
    assert.equal(copy.plugins.some(row => row.name === ENGINE || row.name === BASE_ENGINE), false)
    await on.close()
  } finally { removeHome(home) }
})

test('an old hash-only copy keeps the old rule when DSH changed in the same upgrade', async () => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-preset-copies-'))
  try {
    const binding = { id: 'anbot-preset-legacy', base: 'standard', revision: hashOf(standardRows({ engine: false })) }
    writeEngineRecord(home, { base: 'standard', group: 'delegation', index: 1, row: baseEngineRow() })
    // The new DSH added a row besides the engine swap.
    const on = open(home, documentsOf({ standard: standardRows({ engine: true, extra: [{ id: 'tool-ask-user', name: '@deepseek-ai/dsh-tool-ask-user' }] }) }))
    await assert.rejects(on.rt.ensureBotPreset(binding), /standard changed/u)
    assert.equal(existsSync(copyFile(home, binding)), false)
    await on.close()
  } finally { removeHome(home) }
})

test('a copy opens with its remembered rows when the baseline changed outside the engine row', async () => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-preset-copies-'))
  try {
    const first = open(home, documentsOf({ standard: standardRows({ engine: false }) }))
    const binding = await first.rt.createBotPreset('standard')
    await first.close()

    const second = open(home, documentsOf({
      standard: standardRows({ engine: false, provider: 'fork', extra: [{ id: 'tool-ask-user', name: '@deepseek-ai/dsh-tool-ask-user' }] }),
    }))
    const remembered = readCopyFile(home, binding)
    await second.rt.ensureBotPreset(binding)
    const plugins = second.registry.active.get(binding.id).plugins
    assert.equal(plugins.some(row => row.name === '@deepseek-ai/dsh-tool-ask-user'), false)
    assert.equal(delegationRows(plugins).find(row => row.name === BASE_ENGINE).config.provider, 'fork')
    assert.deepEqual(second.rt.botPresetNotice(binding.id), { state: 'changed', base: 'standard' })
    // Opening does not rewrite what the copy remembers.
    assert.deepEqual(readCopyFile(home, binding), remembered)
    // The update action adopts the current baseline and clears the hint.
    await second.rt.refreshBotPreset(binding)
    assert.equal(second.rt.botPresetNotice(binding.id), undefined)
    assert.equal(readCopyFile(home, binding).plugins.some(row => row.name === '@deepseek-ai/dsh-tool-ask-user'), true)
    await second.rt.ensureBotPreset(binding)
    assert.equal(second.registry.active.get(binding.id).plugins.some(row => row.name === '@deepseek-ai/dsh-tool-ask-user'), true)
    await second.close()
  } finally { removeHome(home) }
})

test('a remembered copy that no longer mounts falls back to the new baseline', async () => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-preset-copies-'))
  try {
    const gone = { id: 'tool-gone', name: '@deepseek-ai/dsh-tool-gone' }
    const first = open(home, documentsOf({ standard: standardRows({ engine: false, extra: [gone] }) }))
    const binding = await first.rt.createBotPreset('standard')
    await first.close()

    const second = open(home, documentsOf({ standard: standardRows({ engine: false }) }), { failOn: row => row.name === gone.name })
    await second.rt.ensureBotPreset(binding)
    const plugins = second.registry.active.get(binding.id).plugins
    assert.deepEqual(engineNames(plugins), [BASE_ENGINE])
    assert.equal(plugins.some(row => row.name === gone.name), false)
    assert.deepEqual(second.rt.botPresetNotice(binding.id), { state: 'updated', base: 'standard' })
    const copy = readCopyFile(home, binding)
    assert.equal(copy.revision, hashOf(standardRows({ engine: false })))
    assert.equal(copy.plugins.some(row => row.name === gone.name), false)
    await second.close()
  } finally { removeHome(home) }
})

test('a ptc copy remembers the whole baseline and its engine row', async () => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-preset-copies-'))
  try {
    const first = open(home, documentsOf({ ptc: otherRows([{ id: 'tool-goal', name: '@deepseek-ai/dsh-tool-goal' }, baseEngineRow()]) }))
    const binding = await first.rt.createBotPreset('ptc')
    const copy = readCopyFile(home, binding)
    assert.equal(copy.plugins.some(row => row.name === BASE_ENGINE), true)
    await first.close()

    const second = open(home, documentsOf({ ptc: otherRows([{ id: 'tool-goal', name: '@deepseek-ai/dsh-tool-goal' }, baseEngineRow()]) }))
    await second.rt.ensureBotPreset(binding)
    assert.equal(second.registry.active.get(binding.id).plugins.some(row => row.name === BASE_ENGINE), true)
    await second.close()
  } finally { removeHome(home) }
})

test('dropping a copy removes the file it remembers with', async () => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-preset-copies-'))
  try {
    const running = open(home, documentsOf({ standard: standardRows({ engine: false }) }))
    const binding = await running.rt.createBotPreset('standard')
    assert.equal(existsSync(copyFile(home, binding)), true)
    await running.rt.dropBotPreset(binding)
    assert.equal(existsSync(copyFile(home, binding)), false)
    await running.close()
  } finally { removeHome(home) }
})

test('a copy id outside the generated shape never reaches the filesystem', async () => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-preset-copies-'))
  try {
    const running = open(home, documentsOf({ standard: standardRows({ engine: false }) }))
    await assert.rejects(running.rt.ensureBotPreset({ id: 'anbot-preset-../../outside', base: 'standard', revision: 'x' }), /Invalid Bot preset ID/u)
    assert.equal(existsSync(join(home, 'outside.yml')), false)
    await running.rt.dropBotPreset({ id: 'anbot-preset-../../outside' })
    assert.equal(existsSync(join(home, 'outside.yml')), false)
    await running.close()
  } finally { removeHome(home) }
})

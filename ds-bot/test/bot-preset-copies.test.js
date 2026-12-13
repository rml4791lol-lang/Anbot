import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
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

function makeRegistry(documents, { failOn, throwOn } = {}) {
  const active = new Map()
  const listed = item => ({ id: item.id, ...(item.broken === undefined ? {} : { broken: item.broken }) })
  return {
    active,
    documents,
    list: async () => [{ id: 'standard' }, { id: 'ptc' }, { id: 'cordis' }, ...[...active.values()].map(listed)],
    readDocument: async base => ({ content: documents[base] }),
    register: async definition => {
      if (throwOn !== undefined && definition.plugins.some(row => throwOn(row))) throw new Error('DSH registration failed')
      // The real registry resolves register() even when the composed tree cannot
      // mount; the definition then lists with its broken diagnostic.
      const broken = failOn !== undefined && definition.plugins.some(row => failOn(row)) ? 'DSH could not load the Bot preset' : undefined
      active.set(definition.id, { id: definition.id, plugins: definition.plugins, ...(broken === undefined ? {} : { broken }) })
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
  const home = mkdtempSync(join(tmpdir(), 'anbot-preset-copies-'))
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
  const home = mkdtempSync(join(tmpdir(), 'anbot-preset-copies-'))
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
  const home = mkdtempSync(join(tmpdir(), 'anbot-preset-copies-'))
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
  const home = mkdtempSync(join(tmpdir(), 'anbot-preset-copies-'))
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
  const home = mkdtempSync(join(tmpdir(), 'anbot-preset-copies-'))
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
  const home = mkdtempSync(join(tmpdir(), 'anbot-preset-copies-'))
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

test('a registration error that is not broken keeps the remembered copy', async () => {
  const home = mkdtempSync(join(tmpdir(), 'anbot-preset-copies-'))
  try {
    const first = open(home, documentsOf({ standard: standardRows({ engine: false }) }))
    const binding = await first.rt.createBotPreset('standard')
    await first.close()
    // A change outside the engine row, so the copy does not auto-update.
    const second = open(home, documentsOf({
      standard: standardRows({ engine: false, extra: [{ id: 'tool-ask-user', name: '@deepseek-ai/dsh-tool-ask-user' }] }),
    }), { throwOn: row => row.name === '@deepseek-ai/dsh-persona' })
    const remembered = readCopyFile(home, binding)
    await assert.rejects(second.rt.ensureBotPreset(binding), /DSH registration failed/u)
    // A transient failure must not cost the copy what it remembers.
    assert.deepEqual(readCopyFile(home, binding), remembered)
    await second.close()
  } finally { removeHome(home) }
})

test('a new-style binding without its copy file rebuilds from the current baseline', async () => {
  const home = mkdtempSync(join(tmpdir(), 'anbot-preset-copies-'))
  try {
    const run = open(home, documentsOf({ standard: standardRows({ engine: false }) }))
    const binding = { id: 'anbot-preset-lost', base: 'standard' }
    await run.rt.ensureBotPreset(binding)
    const plugins = run.registry.active.get(binding.id).plugins
    assert.deepEqual(engineNames(plugins), [BASE_ENGINE])
    assert.deepEqual(run.rt.botPresetNotice(binding.id), { state: 'updated', base: 'standard' })
    const copy = readCopyFile(home, binding)
    assert.equal(copy.revision, hashOf(standardRows({ engine: false })))
    assert.equal(copy.plugins.some(row => row.name === BASE_ENGINE), false)
    await run.close()
  } finally { removeHome(home) }
})

test('a new-style binding whose copy file is corrupt rebuilds from the current baseline', async () => {
  const home = mkdtempSync(join(tmpdir(), 'anbot-preset-copies-'))
  try {
    const binding = { id: 'anbot-preset-broken-file', base: 'standard' }
    mkdirSync(join(home, 'preset-copies'), { recursive: true })
    writeFileSync(copyFile(home, binding), '- id: [unclosed\n', 'utf8')
    const run = open(home, documentsOf({ standard: standardRows({ engine: false }) }))
    await run.rt.ensureBotPreset(binding)
    const plugins = run.registry.active.get(binding.id).plugins
    assert.deepEqual(engineNames(plugins), [BASE_ENGINE])
    assert.deepEqual(run.rt.botPresetNotice(binding.id), { state: 'updated', base: 'standard' })
    assert.equal(readCopyFile(home, binding).revision, hashOf(standardRows({ engine: false })))
    await run.close()
  } finally { removeHome(home) }
})

test('a temporary read error keeps the copy and fails the open', async (t) => {
  if (process.platform === 'win32' || process.getuid?.() === 0) return t.skip('needs a POSIX permission check that root bypasses')
  const home = mkdtempSync(join(tmpdir(), 'anbot-preset-copies-'))
  try {
    const first = open(home, documentsOf({ standard: standardRows({ engine: false }) }))
    const binding = await first.rt.createBotPreset('standard')
    await first.close()
    chmodSync(join(home, 'preset-copies'), 0o000)
    const second = open(home, documentsOf({
      standard: standardRows({ engine: false, extra: [{ id: 'tool-ask-user', name: '@deepseek-ai/dsh-tool-ask-user' }] }),
    }))
    try {
      await assert.rejects(second.rt.ensureBotPreset(binding), error => ['EACCES', 'EPERM'].includes(error?.code))
    } finally {
      chmodSync(join(home, 'preset-copies'), 0o755)
    }
    // The rows are untouched: had the error been read as "missing", the copy
    // would now carry the new baseline's extra row.
    const copy = readCopyFile(home, binding)
    assert.equal(copy.revision, hashOf(standardRows({ engine: false })))
    assert.equal(copy.plugins.some(row => row.name === '@deepseek-ai/dsh-tool-ask-user'), false)
    await second.close()
  } finally { removeHome(home) }
})

test('a failed copy write releases the registration so a retry is not a duplicate', async (t) => {
  if (process.platform === 'win32' || process.getuid?.() === 0) return t.skip('needs a POSIX permission check that root bypasses')
  const home = mkdtempSync(join(tmpdir(), 'anbot-preset-copies-'))
  try {
    const run = open(home, documentsOf({ standard: standardRows({ engine: false }) }))
    const binding = { id: 'anbot-preset-no-write', base: 'standard' }
    chmodSync(home, 0o500)
    try {
      await assert.rejects(run.rt.ensureBotPreset(binding), error => ['EACCES', 'EPERM'].includes(error?.code))
    } finally {
      chmodSync(home, 0o755)
    }
    assert.equal(run.registry.active.has(binding.id), false)
    // The definition was released; the next open must not hit a duplicate id.
    await run.rt.ensureBotPreset(binding)
    assert.deepEqual(run.rt.botPresetNotice(binding.id), { state: 'updated', base: 'standard' })
    assert.deepEqual(engineNames(run.registry.active.get(binding.id).plugins), [BASE_ENGINE])
    await run.close()
  } finally { removeHome(home) }
})

test('the update action refuses a copy id outside the generated shape', async () => {
  const home = mkdtempSync(join(tmpdir(), 'anbot-preset-copies-'))
  try {
    const running = open(home, documentsOf({ standard: standardRows({ engine: false }) }))
    await assert.rejects(running.rt.refreshBotPreset({ id: 'anbot-preset-../../outside', base: 'standard' }), /Invalid Bot preset ID/u)
    assert.equal(existsSync(join(home, 'outside.yml')), false)
    await running.close()
  } finally { removeHome(home) }
})

test('a Bot preset that DSH cannot load leaves no copy file behind', async () => {
  const home = mkdtempSync(join(tmpdir(), 'anbot-preset-copies-'))
  try {
    const broken = open(home, documentsOf({ standard: standardRows({ engine: false }) }), { failOn: row => row.name === '@deepseek-ai/dsh-persona' })
    await assert.rejects(broken.rt.createBotPreset('standard'), /could not load the Bot preset|broken/u)
    assert.equal(existsSync(join(home, 'preset-copies')) ? readdirSync(join(home, 'preset-copies')).length : 0, 0)
    await broken.close()
  } finally { removeHome(home) }
})

test('an old binding opens read-only on restart, keeping its revision and writing no copy', async () => {
  const home = mkdtempSync(join(tmpdir(), 'anbot-preset-copies-'))
  try {
    const standard = standardRows({ engine: false })
    const binding = { id: 'anbot-preset-legacy', base: 'standard', revision: hashOf(standard) }
    writeFileSync(join(home, 'state.json'), JSON.stringify({
      version: 1, mainBotIds: ['b'],
      bots: { b: { id: 'b', sessionId: 's', name: 'B', role: '', instructions: '', createdAt: 1, presetBinding: binding } },
      rooms: {}, agents: {}, sections: [], capabilities: { items: {} }, exchanges: [], exchangeTurns: {}, revision: 1,
    }))
    const run = open(home, documentsOf({ standard }))
    await run.rt.load()
    // Recovery only registers the old id; it never writes a copy or drops the remembered hash.
    assert.equal(existsSync(join(home, 'preset-copies')), false)
    const saved = JSON.parse(readFileSync(join(home, 'state.json'), 'utf8'))
    assert.equal(saved.bots.b.presetBinding.revision, hashOf(standard))
    assert.equal(saved.bots.b.capability, 'lead')
    assert.equal(saved.bots.b.agentPreset, 'anbot-lead')
    assert.deepEqual(engineNames(run.registry.active.get(binding.id).plugins), [BASE_ENGINE])
    await run.close()
  } finally { removeHome(home) }
})

test('restoring an old copy reads it without rewriting the file', async () => {
  const home = mkdtempSync(join(tmpdir(), 'anbot-preset-copies-'))
  try {
    const first = open(home, documentsOf({ standard: standardRows({ engine: true }) }))
    const binding = await first.rt.createBotPreset('standard')
    await first.close()
    const file = copyFile(home, binding)
    const before = readFileSync(file, 'utf8')

    const second = open(home, documentsOf({ standard: standardRows({ engine: true }) }))
    await second.rt.restoreBotPreset(binding)
    assert.equal(readFileSync(file, 'utf8'), before)
    assert.deepEqual(engineNames(second.registry.active.get(binding.id).plugins), [ENGINE])
    await second.close()
  } finally { removeHome(home) }
})

test('a ptc copy remembers the whole baseline and its engine row', async () => {
  const home = mkdtempSync(join(tmpdir(), 'anbot-preset-copies-'))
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
  const home = mkdtempSync(join(tmpdir(), 'anbot-preset-copies-'))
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
  const home = mkdtempSync(join(tmpdir(), 'anbot-preset-copies-'))
  try {
    const running = open(home, documentsOf({ standard: standardRows({ engine: false }) }))
    await assert.rejects(running.rt.ensureBotPreset({ id: 'anbot-preset-../../outside', base: 'standard', revision: 'x' }), /Invalid Bot preset ID/u)
    assert.equal(existsSync(join(home, 'outside.yml')), false)
    await running.rt.dropBotPreset({ id: 'anbot-preset-../../outside' })
    assert.equal(existsSync(join(home, 'outside.yml')), false)
    await running.close()
  } finally { removeHome(home) }
})

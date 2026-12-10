import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { fakeContext } from './fake-ctx.js'
import { install as installWorkflowRuns } from '../src/features/workflow/host/workflow-runs.js'
import { install as installPrompt } from '../src/host/prompt.js'
import { engineeringProvider } from '../src/features/skills/host/goal-skills.js'
import { engineeringPresets } from '../src/shared/engineering-presets.js'
import { defaultProductWorkflowsDir, readDefinition } from '../src/features/workflow/host/workflow-definitions.js'

const WORKFLOW_SKILL = 'anbot-workflow-authoring'

// One Bot in its own chat, a task outside a group, a group round and a local
// agent Session, with a workflow tool visible to the model sessions only.
function fixture({ workflowTool = true, local = false } = {}) {
  const ctx = fakeContext()
  ctx.tools.get = (name, agent) => workflowTool && name === 'workflow' && agent?.id !== undefined
    ? { name: 'workflow' }
    : undefined
  const state = { bots: { bot: { id: 'bot', name: 'Bot' } } }
  const rt = {
    ctx,
    state,
    teamTools: [],
    chatOwners: new Map([['chat', 'bot'], ['task', 'bot']]),
    groupOwners: new Map([['group', { botId: 'bot', roomId: 'room' }]]),
    taskOwners: new Map([['task', { taskId: 't1', botId: 'bot' }], ['group-task', { taskId: 't2', botId: 'bot', roomId: 'room' }]]),
    botOf: id => (id === 'bot' ? state.bots.bot : undefined),
    chatOf: id => (id === 'bot' ? 'chat' : undefined),
    selfOf: id => rt.chatOwners.get(id) ?? rt.groupOwners.get(id)?.botId,
    isBotSession: id => rt.chatOwners.has(id) || rt.groupOwners.has(id),
    isLocalAgentSession: id => local && id === 'local',
    localAgentOf: bot => (local && bot?.model === 'local-codex-cli/gpt' ? bot.model : undefined),
    load: async () => {},
    save: async () => {},
    warn() {},
  }
  installWorkflowRuns(rt)
  return { ctx, rt, section: () => ctx.sections.get('bot-workflow') }
}

test('the bot-workflow segment appears only for a model Bot Session with the workflow tool', () => {
  const { section } = fixture()
  assert.ok(section(), 'the segment is registered')
  const text = section().text({ agent: { id: 'chat' } })
  assert.match(text, /workflow_list/)
  assert.match(text, /workflow_run/)
  assert.match(text, /run_in_background: true/)
  assert.match(text, /Load the `anbot-workflow-authoring` skill/)
  assert.match(text, /phase\("Collect"\)/)
  assert.equal(section().text({ agent: undefined }), '')
  assert.equal(section().text({ agent: { id: 'group' } }), '')
  assert.equal(section().text({ agent: { id: 'group-task' } }), '')
  assert.equal(section().text({ agent: { id: 'person' } }), '')
})

test('the segment is absent without the workflow tool and for a local agent Session', () => {
  assert.equal(fixture({ workflowTool: false }).section().text({ agent: { id: 'chat' } }), '')
  const local = fixture({ local: true })
  assert.equal(local.section().text({ agent: { id: 'local' } }), '')
  // A model Bot is unaffected by another Bot's local route.
  assert.match(local.section().text({ agent: { id: 'chat' } }), /workflow_run/)
  // A Bot whose own route is a local CLI has no workflow tool either.
  local.rt.state.bots.bot.model = 'local-codex-cli/gpt'
  assert.equal(local.section().text({ agent: { id: 'chat' } }), '')
})

test('the eight team-rule sections stay eight and carry no workflow rules', () => {
  const ctx = fakeContext()
  const rt = {
    ctx,
    state: { bots: { bot: { id: 'bot', name: 'Bot' } } },
    botOf: id => (id === 'bot' ? { id: 'bot', name: 'Bot' } : undefined),
    selfOf: id => (id === 'chat' ? 'bot' : undefined),
    chatOf: () => 'chat',
    isMain: () => false,
    isMainForTurn: () => undefined,
    load: async () => {},
    save: async () => {},
    warn() {},
  }
  installPrompt(rt)
  const text = ctx.sections.get('bot-team-rules').text({ agent: { id: 'chat' } })
  assert.equal([...text.matchAll(/^### \d\. /gm)].length, 8)
  assert.doesNotMatch(text, /workflow/i)
  assert.equal(ctx.sections.get('bot-workflow'), undefined, 'no segment is added to the team-rule module')
})

test('the authoring skill is bundled, listed, loadable, and listed by every professional preset', async () => {
  for (const preset of engineeringPresets) {
    assert.ok(preset.skills.some(skill => skill.name === WORKFLOW_SKILL), `${preset.id} recommends ${WORKFLOW_SKILL}`)
  }
  const provider = engineeringProvider()
  const listed = (await provider.list()).find(item => item.name === WORKFLOW_SKILL)
  assert.ok(listed, 'the skill is in the bundled provider catalog')
  assert.equal(listed.source, 'bundled')
  assert.equal(listed.rank, 550)
  assert.deepEqual(listed.invocation, { modelInvocable: true, userInvocable: true })
  assert.equal(listed.provider, 'anbot-engineering')
  assert.ok(listed.resourceBase.path.endsWith('/src/features/skills/host/skills/anbot-workflow-authoring'))
  const loaded = await provider.get({ name: WORKFLOW_SKILL })
  assert.equal(loaded?.name, WORKFLOW_SKILL)
  assert.equal(loaded?.source, 'bundled')
  assert.match(loaded.content, /^# Authoring Anbot workflows/m)
  for (const heading of ['Calling', 'Division', 'Results', 'Information', 'Flow', 'Report', 'Delivery', 'Anti-patterns']) {
    assert.match(loaded.content, new RegExp(`^## \\d\\. ${heading}`, 'm'))
  }
  // The provider only reads: nothing in it can save or rewrite a skill from a conversation.
  for (const key of ['save', 'update', 'write', 'set', 'create']) assert.equal(provider[key], undefined)
})

test('a professional preset brings its product recipes as catalog mounts; an unknown preset brings none', () => {
  const { rt } = fixture()
  const review = rt.workflowPresetMounts('review')
  assert.equal(review.length, 1)
  assert.equal(review[0].name, 'review-changed-files')
  assert.equal(review[0].definitionId, 'review-changed-files')
  assert.equal(review[0].source, 'product')
  assert.equal(review[0].preset, 'review')
  assert.equal(review[0].mode, 'catalog')
  assert.equal(review[0].hash.length, 64)
  for (const preset of ['docs-knowledge', 'development-debug']) {
    const mounts = rt.workflowPresetMounts(preset)
    assert.equal(mounts.length, 1, preset)
    assert.equal(mounts[0].preset, preset)
    assert.equal(mounts[0].mode, 'catalog')
  }
  assert.deepEqual(rt.workflowPresetMounts('frontend'), [])
  assert.deepEqual(rt.workflowPresetMounts('unknown'), [])
  assert.deepEqual(rt.workflowPresetMounts(undefined), [])
})

test('a preset mount stays valid and can be turned always-on or removed', async () => {
  const { rt } = fixture()
  // A product recipe belongs to a Bot that records its professional preset (ADR-029).
  const bot = { id: 'bot', name: 'Bot', preset: 'review', workflowMounts: rt.workflowPresetMounts('review') }
  rt.state.bots.bot = bot
  const views = rt.workflowMountsView('bot')
  assert.equal(views.length, 1)
  assert.equal(views[0].valid, true)
  assert.equal(views[0].mode, 'catalog')
  const mounted = await rt.workflowMount({ botId: 'bot', name: 'review-changed-files', mode: 'always' })
  assert.equal(mounted.mode, 'always')
  assert.equal(bot.workflowMounts[0].mode, 'always')
  const removed = await rt.workflowUnmount({ botId: 'bot', name: 'review-changed-files' })
  assert.equal(removed.removed, true)
  assert.equal(bot.workflowMounts, undefined)
})

test('every recipe declares a header, params, phases and only the base-engine hooks', () => {
  const recipes = [
    ['review', 'review-changed-files', 'array', 'files'],
    ['docs-knowledge', 'collect-merge-verify-sources', 'string', 'question'],
    ['development-debug', 'reproduce-fix-verify', 'string', 'problem'],
  ]
  for (const [preset, id, type, name] of recipes) {
    const def = readDefinition(join(defaultProductWorkflowsDir(), preset), id)
    assert.ok(def, `${preset}/${id}.wf.js is readable`)
    assert.equal(def.name, id)
    assert.ok(def.description.length > 0)
    assert.ok(def.whenToUse.length > 0)
    assert.ok(def.phases.length >= 2)
    assert.equal(def.params[name].type, type)
    assert.equal(def.params[name].required, true)
    assert.match(def.script, /phase\(/)
    assert.match(def.script, /agent\(/)
    // The current DSH engine has no read-only views, report() or artifacts; a recipe
    // that called them would fail on the engine this product ships.
    assert.doesNotMatch(def.script, /\bfiles\.(glob|read|grep)|git\.changedFiles|world\.run|artifact\.|report\(/)
  }
})

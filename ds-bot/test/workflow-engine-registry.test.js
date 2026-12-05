import assert from 'node:assert/strict'
import { test } from 'node:test'
import { install, normalizeEngineRegistration, WORKFLOW_ENGINE_SWITCHES } from '../src/host/workflow-engine-registry.js'

test('a registration keeps only the seven switches and treats a missing one as off', () => {
  assert.equal(normalizeEngineRegistration({ name: 'ds-bot/workflow-engine' }), undefined)
  assert.equal(normalizeEngineRegistration({ name: 'engine', version: '1', capabilities: { journal: 'yes' } }).capabilities.journal, false)
  const entry = normalizeEngineRegistration({
    name: 'ds-bot/workflow-engine',
    version: '0.0.5',
    capabilities: { journal: true, world: true, other: true },
  })
  assert.equal(entry.name, 'ds-bot/workflow-engine')
  assert.deepEqual(entry.capabilities, {
    journal: true, resume: false, escalate: false, holes: false, world: true, report: false, budget: false,
  })
  assert.deepEqual(Object.keys(entry.capabilities), [...WORKFLOW_ENGINE_SWITCHES])
})

test('the service view reports the newest live registration and drops unmounted ones', () => {
  const provided = new Map()
  const ctx = { provide: (name, value) => { provided.set(name, value); return () => {} } }
  const rt = { ctx }
  install(rt)
  const service = provided.get('dsBotWorkflowEngine')
  assert.ok(service)
  assert.deepEqual(rt.workflowEngineView(), { engine: null, instances: 0 })
  const first = service.register({ name: 'ds-bot/workflow-engine', version: '0.0.5', capabilities: {} })
  assert.deepEqual(rt.workflowEngineView(), {
    engine: {
      name: 'ds-bot/workflow-engine',
      version: '0.0.5',
      capabilities: { journal: false, resume: false, escalate: false, holes: false, world: false, report: false, budget: false },
    },
    instances: 1,
  })
  const second = service.register({ name: 'ds-bot/workflow-engine', version: '0.0.6', capabilities: { journal: true } })
  assert.equal(rt.workflowEngineView().engine.version, '0.0.6')
  first()
  assert.equal(rt.workflowEngineView().instances, 1)
  second()
  assert.deepEqual(rt.workflowEngineView(), { engine: null, instances: 0 })
  assert.equal(service.view, rt.workflowEngineView)
})

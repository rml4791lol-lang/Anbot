import assert from 'node:assert/strict'
import { test } from 'node:test'
import { install, normalizeEngineRegistration, WORKFLOW_ENGINE_SWITCHES } from '../src/features/workflow/host/workflow-engine-registry.js'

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

test('the control of the live runs reaches the host, and only the host: the view does not carry it', () => {
  const control = { answer: () => true, fillHole: () => true, live: () => false }
  const entry = normalizeEngineRegistration({ name: 'e', version: '1', capabilities: { escalate: true }, control: { ...control, extra: 'x' } })
  assert.deepEqual(Object.keys(entry.control).sort(), ['answer', 'fillHole', 'live'])
  assert.equal(entry.control.answer, control.answer)
  // A control without its functions is not one.
  assert.equal(normalizeEngineRegistration({ name: 'e', version: '1', control: 'none' }).control, undefined)
  assert.equal(normalizeEngineRegistration({ name: 'e', version: '1', control: { answer: 'text' } }).control, undefined)

  const provided = new Map()
  const ctx = { provide: (name, value) => { provided.set(name, value); return () => {} } }
  const rt = { ctx }
  install(rt)
  const service = provided.get('dsBotWorkflowEngine')
  assert.equal(rt.workflowEngineControl(), undefined)
  const stop = service.register({ name: 'e', version: '1', capabilities: {}, control })
  for (const method of ['answer', 'fillHole', 'live']) assert.equal(rt.workflowEngineControl()?.[method], control[method])
  assert.deepEqual(Object.keys(rt.workflowEngineView().engine), ['name', 'version', 'capabilities'])
  assert.equal(JSON.stringify(rt.workflowEngineView()).includes('control'), false)
  stop()
  assert.equal(rt.workflowEngineControl(), undefined)
})

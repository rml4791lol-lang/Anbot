import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mattersOf, projectOf } from '../src/features/matters/client/matters-model.js'

const bot = (id, tasks, extra = {}) => ({ id, name: id, sessionId: id, ...extra, tasks })

test('a folder groups by its last segment, and a blank folder does not', () => {
  assert.deepEqual(projectOf('/work/anbot'), { id: '/work/anbot', name: 'anbot', parent: 'work' })
  assert.deepEqual(projectOf('C:\\work\\anbot\\'), { id: 'C:\\work\\anbot', name: 'anbot', parent: 'work' })
  assert.deepEqual(projectOf(''), { id: '', name: '', parent: '' })
  assert.deepEqual(projectOf(undefined), { id: '', name: '', parent: '' })
})

test('matters group by project, pin what is running, and count the same active set as the composer', () => {
  const model = mattersOf({
    bots: [
      bot('bunny', [
        { id: 't1', title: 'Build check', status: 'running', workDir: '/work/anbot', startedAt: 10, summary: 'Checking the build' },
        { id: 't2', title: 'Read the code', status: 'waiting_approval', workDir: '/work/anbot', startedAt: 30 },
        { id: 'old', title: 'Old note', status: 'completed', workDir: '/work/anbot', startedAt: 1 },
      ]),
      bot('writer', [
        { id: 't3', title: 'Draft', status: 'completed', workDir: '/work/notes', startedAt: 20 },
        { id: 't4', title: 'Same name', status: 'failed', workDir: '/other/anbot', startedAt: 4 },
      ], { workDir: '/fallback' }),
      bot('idle', [{ id: '', title: 'skip' }, { title: 'no id' }]),
    ],
  })
  assert.equal(model.active, 2)
  assert.deepEqual(model.groups.map(group => group.label), ['work/anbot', 'notes', 'other/anbot'])
  assert.deepEqual(model.groups[0].items.map(item => item.title), ['Read the code', 'Build check', 'Old note'])
  assert.equal(model.groups[0].items[1].step, 'Checking the build')
  assert.equal(model.groups[0].items[0].active, true)
  assert.equal(model.groups[1].items[0].active, false)
  assert.equal(model.items.some(item => item.id === ''), false)
})

test('a task with no folder of its own uses the Bot folder, and none at all stays ungrouped', () => {
  const model = mattersOf({
    bots: [
      bot('bunny', [{ id: 't1', title: 'Loose', status: 'queued', startedAt: 2 }], { workDir: '/repos/atlas' }),
      bot('writer', [{ id: 't2', title: 'Nowhere', status: 'running', startedAt: 3 }]),
    ],
  })
  assert.deepEqual(model.groups.map(group => [group.label, group.items.map(item => item.id)]), [
    ['', ['t2']],
    ['atlas', ['t1']],
  ])
  assert.equal(model.items[0].chatId, 'writer')
})

test('an empty roster is an empty list', () => {
  assert.deepEqual(mattersOf(null), { items: [], groups: [], active: 0 })
  assert.deepEqual(mattersOf({ bots: [] }), { items: [], groups: [], active: 0 })
})

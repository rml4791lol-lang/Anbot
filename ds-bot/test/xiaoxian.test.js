import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'node:test'

import { CONTEXT_LIMIT, parseContext, parseGoal } from '../src/features/xiaoxian/host/space-context.js'
import { createSpaceStore } from '../src/features/xiaoxian/host/store.js'
import { XIAOXIAN_METHOD } from '../src/features/xiaoxian/host/method.js'
import { installView } from '../src/features/xiaoxian/host/view.js'

const roots = []
function fresh() {
  const root = mkdtempSync(join(tmpdir(), 'xiaoxian-'))
  roots.push(root)
  return { root, store: createSpaceStore(root) }
}

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop(), { recursive: true, force: true })
})

test('a new task space writes context.md with the goal and the empty state', () => {
  const { root, store } = fresh()
  const space = store.create({ name: '上线 v0.1', goal: '发到商店' })
  assert.match(space.id, /^sp_[0-9a-f]{8}$/)
  assert.equal(space.revision.length, 12)

  const text = readFileSync(join(root, space.id, 'context.md'), 'utf8')
  assert.equal(parseGoal(text), '发到商店')
  assert.match(parseContext(text), /## 最新进展/)
  assert.match(text, /目标由事项同步写出/)
})

test('a write with the current revision lands and moves the revision', () => {
  const { store } = fresh()
  const space = store.create({ name: '一件事', goal: '做完' })

  const result = store.writeContext(space.id, { revision: space.revision, summary: '## 最新进展\n\n开始了' })
  assert.equal(result.ok, true)
  assert.notEqual(result.revision, space.revision)

  const read = store.readContext(space.id)
  assert.equal(read.revision, result.revision)
  assert.match(read.summary, /开始了/)
})

test('a stale revision is refused and carries the current state back', () => {
  const { store } = fresh()
  const space = store.create({ name: '一件事' })
  const first = store.readContext(space.id)
  store.writeContext(space.id, { revision: first.revision, summary: '## 最新进展\n\n别人写的' })

  const stale = store.writeContext(space.id, { revision: first.revision, summary: '## 最新进展\n\n我写的' })
  assert.equal(stale.ok, false)
  assert.equal(stale.code, 'SPACE_CONTEXT_CONFLICT')
  assert.match(stale.current_summary, /别人写的/)
  assert.equal(stale.current_content_truncated, false)
})

test('sections merge by heading and leave the other sections alone', () => {
  const { store } = fresh()
  const space = store.create({ name: '一件事' })
  const read = store.readContext(space.id)

  const result = store.writeContext(space.id, {
    revision: read.revision,
    sections: [{ heading: '约定', content: '周末不发版' }],
  })
  assert.equal(result.ok, true)

  const after = store.readContext(space.id)
  assert.match(after.summary, /## 约定\n\n周末不发版/)
  assert.match(after.summary, /## 下一步/)
  assert.match(after.summary, /## 待定问题/)
})

test('the state stops at 32000 characters and says how much to cut', () => {
  const { store } = fresh()
  const space = store.create({ name: '一件事' })
  const read = store.readContext(space.id)
  const tooLong = 'x'.repeat(CONTEXT_LIMIT + 50)

  assert.throws(
    () => store.writeContext(space.id, { revision: read.revision, summary: tooLong }),
    /上限 32000.*删掉 50/,
  )
})

test('the method names the tools a steward uses', () => {
  assert.match(XIAOXIAN_METHOD, /xiaoxian_space_context_read/)
  assert.match(XIAOXIAN_METHOD, /32/)
  assert.match(XIAOXIAN_METHOD, /什么时候找负责人/)
})

test('a new store on the same root reads the spaces and their revisions back', () => {
  const { root, store } = fresh()
  const space = store.create({ name: '留着的', goal: '还在' })
  const reopened = createSpaceStore(root)
  const read = reopened.readContext(space.id)
  assert.equal(read.revision, space.revision)
  assert.equal(read.goal, '还在')
  assert.ok(existsSync(join(root, 'index.json')))
})

test('the panel view lists the spaces and opens the first one', async () => {
  const { root } = fresh()
  const rt = { home: root }
  installView(rt)
  const first = await rt.xiaoxianCreate({ name: '甲方交付', goal: '这周交' })
  await rt.xiaoxianCreate({ name: '第二件', goal: '下周' })

  const view = await rt.xiaoxianView({})
  assert.deepEqual(view.spaces.map(space => space.name), ['甲方交付', '第二件'])
  assert.equal(view.detail.id, first.id)
  assert.equal(view.detail.goal, '这周交')
  assert.equal(view.detail.revision, first.revision)
  assert.match(view.detail.summary, /## 最新进展/)

  const opened = await rt.xiaoxianView({ id: view.spaces[1].id })
  assert.equal(opened.detail.name, '第二件')
})

test('changing the goal through the view rewrites context.md', async () => {
  const { root } = fresh()
  const rt = { home: root }
  installView(rt)
  const space = await rt.xiaoxianCreate({ name: '一件事', goal: '旧目标' })
  const updated = await rt.xiaoxianUpdate({ id: space.id, goal: '新目标' })
  assert.equal(updated.goal, '新目标')
  assert.equal(parseGoal(readFileSync(join(root, 'xiaoxian', space.id, 'context.md'), 'utf8')), '新目标')
})

test('a write through the view answers a stale revision with the conflict', async () => {
  const { root } = fresh()
  const rt = { home: root }
  installView(rt)
  const space = await rt.xiaoxianCreate({ name: '一件事' })
  const read = await rt.xiaoxianView({ id: space.id })

  const landed = await rt.xiaoxianWriteContext({ id: space.id, revision: read.detail.revision, summary: '## 最新进展\n\n我写的' })
  assert.equal(landed.ok, true)
  assert.notEqual(landed.revision, read.detail.revision)

  const stale = await rt.xiaoxianWriteContext({ id: space.id, revision: read.detail.revision, summary: '## 最新进展\n\n又写' })
  assert.equal(stale.ok, false)
  assert.equal(stale.code, 'SPACE_CONTEXT_CONFLICT')
  assert.match(stale.current_summary, /我写的/)
})

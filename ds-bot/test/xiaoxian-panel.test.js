import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'

import { installLocale } from '../src/client/i18n.js'
import {
  TaskSpaceList,
  sectionsOf,
  XIAOXIAN_TAB_ID,
  XIAOXIAN_TAB_KIND,
  installXiaoxianTab,
  xiaoxianTabDefinition,
} from '../src/features/xiaoxian/client.js'

const require = createRequire(new URL('../package.json', import.meta.url))
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')

installLocale({
  register: () => () => {},
  bind: () => key => key,
  getLocale: () => ({ active: 'en', locales: [] }),
  addLanguage: () => () => {},
})

test('the panel is a right-column tab of its own', () => {
  const definition = xiaoxianTabDefinition()
  assert.equal(definition.id, XIAOXIAN_TAB_ID)
  assert.equal(definition.kind, XIAOXIAN_TAB_KIND)
  assert.equal(definition.guide[0].id, 'xiaoxian')
  assert.equal(definition.guide[0].order, 45)
})

test('installing the tab registers its body and title under our key', () => {
  const calls = []
  const tabs = { definitions: [], register(definition) { this.definitions.push(definition); return () => {} } }
  const ctx = {
    get: name => (name === 'sidebarRightTabs' ? tabs : undefined),
    slots: {
      register(entry) { calls.push(entry); return () => {} },
      inject(deps, run) { run({}) ; return () => {} },
    },
  }
  const dispose = installXiaoxianTab(ctx, { face: () => ({ hooks: {} }) })
  assert.equal(tabs.definitions.length, 1)
  assert.deepEqual(calls.map(entry => entry.name), ['sidebar.right.pane.tab', 'sidebar.right.pane.tab.title'])
  assert.deepEqual(calls.map(entry => entry.key), [XIAOXIAN_TAB_ID, XIAOXIAN_TAB_ID])
  assert.equal(typeof dispose, 'function')
})

test('the brief is split by heading for the panel', () => {
  const sections = sectionsOf('## 最新进展\n\n做完了\n\n## 待定问题\n\n要不要发')
  assert.deepEqual(sections.map(section => section.heading), ['最新进展', '待定问题'])
  assert.equal(sections[0].body, '做完了')
  assert.deepEqual(sectionsOf('没有标题的一段'), [{ heading: '', body: '没有标题的一段' }])
  assert.deepEqual(sectionsOf(''), [])
})

test('the list offers to open a task space and names the work', () => {
  const html = renderToStaticMarkup(React.createElement(TaskSpaceList, {
    data: { spaces: [{ id: 'sp_1', name: '甲方交付', goal: '这周交', revision: 'abc123456789', preview: '开始对了' }] },
    onOpen: () => {},
    onNew: () => {},
    loading: false,
  }))
  assert.match(html, /Xiao An/)
  assert.match(html, /New task space/)
  assert.match(html, /甲方交付/)
  assert.match(html, /abc123456789/)
})

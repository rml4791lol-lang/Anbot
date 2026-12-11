import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { filterTree, placeTree, placesOf } from '../src/features/files/client/files-page.js'
import { DeskView } from '../src/features/workbench/client/desk-page.js'
import { installLocale, t } from '../src/client/i18n.js'

const require = createRequire(new URL('../package.json', import.meta.url))
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')

test('the file tree is the folders the host already named', () => {
  const places = placesOf({
    team: '/work/team',
    folders: [{ path: '/work/anbot', title: 'anbot' }, { path: '/work/anbot/notes', title: 'notes' }],
  })
  assert.deepEqual(places.map(folder => folder.path), ['/work/team', '/work/anbot', '/work/anbot/notes'])
  const tree = placeTree(places)
  assert.deepEqual(tree.map(node => node.name), ['work'])
  const work = tree[0].children.map(node => node.name)
  assert.deepEqual(work, ['team', 'anbot'])
  assert.deepEqual(tree[0].children[1].children.map(node => node.name), ['notes'])
  assert.deepEqual(filterTree(tree, 'notes').map(node => node.name), ['work'])
  assert.deepEqual(filterTree(tree, 'notes')[0].children.map(node => node.name), ['anbot'])
  assert.deepEqual(filterTree(tree, 'missing'), [])
  assert.deepEqual(placesOf({ team: '', folders: [] }), [])
})

test('the publishing desk starts on the schedule and has no invented posts', () => {
  installLocale({
    register: () => () => {},
    bind: () => key => key,
    getLocale: () => ({ active: 'en', locales: [] }),
    addLanguage: () => () => {},
  })
  const html = renderToStaticMarkup(React.createElement(DeskView))
  assert.match(html, /aria-pressed="true"/)
  assert.match(html, /Nothing is scheduled/)
  assert.equal(html.includes('林间课堂'), false)
  assert.equal(html.includes('三分钟'), false)
  assert.equal(t('Schedule'), 'Schedule')
})

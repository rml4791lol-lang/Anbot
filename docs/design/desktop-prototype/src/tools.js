// Two tools of 工作台, each in a module's page: 文件 and 知识库. Both are whole tools a person
// acts in; what the Bots do on them shows in the page's side column (workbench.js ModulePage).
import { createElement as h, useEffect, useRef, useState } from 'react'
import { t } from '@client/i18n.js'
import { ChevronDownIcon, ChevronRightIcon, FolderIcon } from '@client/icons.js'

// 文件: every file Anbot keeps has one fixed place (one kind of file, one place). What lies
// outside those places is named and put back on request; a Bot never deletes.
// A path with `count` and no files is a folder whose contents are only counted (图片, 分支).
const PLACES = [
  { path: '内容/书单视频/源', files: [['成片.mp4', '48 MB'], ['封面.psd', '12 MB'], ['文案.md', '3 KB']] },
  { path: '内容/书单视频/发布', files: [['抖音-标题.txt', '1 KB'], ['小红书-标签.txt', '1 KB']] },
  { path: '内容/长文拆卡', files: [['卡片.md', '9 KB']] },
  { path: '内容/长文拆卡/图', count: '9 张' },
  { path: '工程/anbot/worktree', count: '6 个分支' },
  { path: '研究/目录隔离', files: [['13 家初稿.md', '40 KB']] },
]
const files = {
  stray: [
    { name: '封面-最终版2.psd', where: '下载', place: '内容/书单视频/源', size: '12 MB' },
    { name: '分镜-第3版-备份.png', where: '桌面', place: '内容/书单视频/源', size: '2 MB' },
    { name: '竞品清单(1).xlsx', where: '下载', place: '研究/目录隔离', size: '18 KB' },
  ],
  said: '',
}

// The same place list as a tree: every path is folders, every file its leaf. Built on each
// draw because 归位 writes a file back into its place.
function buildTree() {
  const root = { kind: 'dir', name: '', path: '', children: [] }
  for (const place of PLACES) {
    let node = root
    for (const part of place.path.split('/')) {
      const path = node.path ? `${node.path}/${part}` : part
      let next = node.children.find(child => child.kind === 'dir' && child.path === path)
      if (!next) {
        next = { kind: 'dir', name: part, path, children: [] }
        node.children.push(next)
      }
      node = next
    }
    if (place.count) node.count = place.count
    for (const [name, size] of place.files ?? []) node.children.push({ kind: 'file', name, size, path: `${node.path}/${name}` })
  }
  return root.children
}

function filterTree(nodes, query) {
  return nodes.reduce((shown, node) => {
    if (node.kind === 'file') {
      if (node.name.toLowerCase().includes(query)) shown.push(node)
      return shown
    }
    if (node.name.toLowerCase().includes(query)) {
      shown.push(node)
      return shown
    }
    const children = filterTree(node.children, query)
    if (children.length > 0) shown.push({ ...node, children })
    return shown
  }, [])
}

function folderCount(node) {
  if (node.count) return node.count
  const children = node.children.length
  const filesIn = node.children.filter(child => child.kind === 'file').length
  if (children === 0) return ''
  if (filesIn === children) return t('{count} files', { count: children })
  if (filesIn === 0) return t('{count} folders', { count: children })
  return t('{count} items', { count: children })
}

// A page fits its name on one line and its place on the next, with a break only after "/".
const pathParts = path => path.split('/').flatMap((part, index, all) => index < all.length - 1 ? [part, '/', h('wbr', { key: index })] : [part])

const FileGlyph = () => h('svg', { width: 15, height: 15, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
  h('path', { d: 'M5.5 3h5.2L15 7.3V17h-9.5z' }),
  h('path', { d: 'M10.6 3v4.4h4.4' }))

export function FilesTool() {
  const [, redraw] = useState(0)
  const [query, setQuery] = useState('')
  const [folded, setFolded] = useState({})
  useEffect(() => { setFolded({}) }, [query])

  const put = item => {
    files.stray = files.stray.filter(one => one !== item)
    const place = PLACES.find(one => one.path === item.place)
    place?.files.push([item.name, item.size])
    files.said = t('{name} is back in {place}', { name: item.name, place: item.place })
    setFolded(old => {
      if (Object.keys(old).length === 0) return old
      const next = { ...old }
      const parts = item.place.split('/')
      for (let depth = 1; depth <= parts.length; depth += 1) delete next[parts.slice(0, depth).join('/')]
      return next
    })
    redraw(count => count + 1)
  }

  const said = query.trim().toLowerCase()
  const tree = buildTree()
  const shown = said ? filterTree(tree, said) : tree

  const renderRows = (nodes, depth) => nodes.map(node => {
    const pad = { paddingLeft: `${depth * 18}px` }
    if (node.kind === 'file') {
      return h('div', { key: node.path, className: 'bt-files-row bt-files-file', style: pad },
        h('span', { className: 'bt-files-chev', 'aria-hidden': true }),
        h(FileGlyph),
        h('span', { className: 'bt-files-name' }, node.name),
        node.size ? h('span', { className: 'bt-files-size' }, node.size) : null)
    }
    const open = !folded[node.path]
    const isFoldable = node.children.length > 0
    const count = said ? '' : folderCount(node)
    return h('div', { key: node.path, className: 'bt-files-group' },
      h(isFoldable ? 'button' : 'div', {
        type: isFoldable ? 'button' : undefined,
        className: 'bt-files-row bt-files-dir',
        style: pad,
        'aria-expanded': isFoldable ? open : undefined,
        'data-foldable': isFoldable ? '' : undefined,
        onClick: isFoldable ? () => setFolded(old => ({ ...old, [node.path]: !old[node.path] })) : undefined,
      },
        h('span', { className: 'bt-files-chev', 'aria-hidden': true }, isFoldable ? (open ? h(ChevronDownIcon) : h(ChevronRightIcon)) : null),
        h(FolderIcon),
        h('span', { className: 'bt-files-name' }, node.name),
        count ? h('span', { className: 'bt-files-count' }, count) : null),
      open ? renderRows(node.children, depth + 1) : null)
  })

  return h('div', { className: 'bt-files' },
    h('section', { className: 'bt-files-tree' },
      h('input', { type: 'search', className: 'bt-input bt-files-search', value: query, placeholder: t('Search the files'), 'aria-label': t('Search the files'), onChange: event => setQuery(event.target.value) }),
      h('div', { className: 'bt-files-tree-body' },
        shown.length === 0
          ? h('p', { className: 'bt-files-none' }, t('No file matches.'))
          : renderRows(shown, 0))),
    h('div', { className: 'bt-files-side' },
      h('section', { className: 'bt-files-stray' },
        h('h2', null, t('Not in place'), h('span', { className: 'bt-files-badge', 'data-zero': files.stray.length === 0 ? '' : undefined }, files.stray.length)),
        files.stray.length === 0
          ? h('p', { className: 'bt-mod-note' }, t('Everything is in place.'))
          : h('ul', null, files.stray.map(item => h('li', { key: item.name },
            h('b', null, item.name),
            h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: () => put(item) }, t('Put it back')),
            h('span', { className: 'bt-files-where' }, t('in {where} now · its place is', { where: item.where }), ' ', h('span', { className: 'bt-files-path' }, pathParts(item.place))))))),
      files.said ? h('p', { className: 'bt-files-said', role: 'status' }, files.said) : null,
      h('section', { className: 'bt-files-laws' },
        h('h2', null, t('The rules')),
        h('ul', null, [t('One kind of file, one place.'), t('A Bot never deletes: it names what is out of place and puts it back when asked.'), t('What it is not sure about, it asks first.')].map(text => h('li', { key: text }, text)))))
  )
}

// 知识库: the person's rules, what the team learned, and what it read. A note opens in place.
const NOTES = [
  { id: 'n1', kind: 'rule', title: '新排的内容先给我看几条，再放开', from: 'bot-anbot', when: '11-28', text: '排好的内容先等过目，你批准了到点才发。' },
  { id: 'n2', kind: 'rule', title: 'AI 做的内容要标注', from: 'bot-anbot', when: '11-20', text: '发之前检查一遍标注，国内平台都要求。' },
  { id: 'n3', kind: 'exp', title: '分镜全用近景会被退回', from: 'bot-chef', when: '12-03', text: '第 2 版分镜景别太单一，退回重画。景别要有远、中、近。' },
  { id: 'n4', kind: 'exp', title: '窄屏下底栏要竖排', from: 'bot-dalaran', when: '12-02', text: '390 宽时三个按钮挤成一行。改成竖排，按钮不小于 32。' },
  { id: 'n5', kind: 'ref', title: '13 家产品的目录隔离', from: 'bot-detective', when: '12-01', text: '每家一页，都有出处。3 家的资料待补。' },
  { id: 'n6', kind: 'ref', title: '国内平台的发布接口', from: 'bot-scout', when: '11-18', text: '只有 B站和快手有官方发布接口，其余走浏览器自动化。' },
]
const KINDS = [['all', 'All'], ['rule', 'Your rules'], ['exp', 'Experience'], ['ref', 'References']]

export function NotesTool({ roster }) {
  const [kind, setKind] = useState('all')
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(null)
  const rows = useRef(new Map())
  useEffect(() => {
    const node = open ? rows.current.get(open) : null
    node?.scrollIntoView({ block: 'nearest' })
  }, [open])
  const shown = NOTES.filter(note => (kind === 'all' || note.kind === kind) && (query.trim() === '' || `${note.title}${note.text}`.includes(query.trim())))
  return h('div', { className: 'bt-notes' },
    h('nav', { className: 'bt-notes-kinds', 'aria-label': t('Kinds of notes') },
      KINDS.map(([id, label]) => h('button', { key: id, type: 'button', 'aria-pressed': kind === id, onClick: () => setKind(id) },
        h('span', { className: 'bt-notes-kind' }, h('i', { className: 'bt-notes-dot', 'data-kind': id, 'aria-hidden': true }), t(label)),
        h('span', { className: 'bt-notes-n' }, id === 'all' ? NOTES.length : NOTES.filter(note => note.kind === id).length)))),
    h('div', { className: 'bt-notes-list' },
      h('input', { type: 'search', className: 'bt-input bt-notes-search', value: query, placeholder: t('Search the notes'), 'aria-label': t('Search the notes'), onChange: event => setQuery(event.target.value) }),
      h('div', { className: 'bt-notes-scroll' },
        shown.length === 0 ? h('p', { className: 'bt-mod-note' }, t('No note matches.')) : null,
        h('ul', null, shown.map(note => h('li', { key: note.id, ref: node => { if (node) rows.current.set(note.id, node) } },
          h('button', { type: 'button', className: 'bt-notes-row', 'aria-expanded': open === note.id, onClick: () => setOpen(open === note.id ? null : note.id) },
            h('i', { className: 'bt-notes-dot', 'data-kind': note.kind, 'aria-hidden': true }),
            h('b', null, note.title),
            h('span', { className: 'bt-notes-meta' }, note.kind === 'rule' ? t('You') : roster.byId[note.from]?.name ?? '', ' · ', note.when)),
          open === note.id ? h('p', { className: 'bt-notes-text' }, note.text) : null)))))
  )
}

export const TOOLS_CSS = `
/* 文件: the tree panel and the action column both fill the page body. */
.bt-files{display:grid;grid-template-columns:minmax(0,1.35fr) minmax(0,1fr);gap:18px;height:100%;min-height:0;box-sizing:border-box;padding-bottom:16px;min-width:0}
.bt-files-tree{display:flex;flex-direction:column;min-width:0;min-height:0;padding:14px 12px 8px;border-radius:12px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line-2)}
.bt-files-search{flex:none;width:100%;margin:0 0 10px}
.bt-files-tree-body{flex:1;min-height:0;overflow-y:auto;scrollbar-width:thin;padding-bottom:2px}
.bt-files-row{display:flex;align-items:center;gap:6px;min-width:0;width:100%;height:30px;padding:0 8px 0 0;border:0;border-radius:6px;background:transparent;color:inherit;font:inherit;text-align:left}
.bt-files-dir[data-foldable]{cursor:pointer}
.bt-files-dir[data-foldable]:hover{background:var(--bt-hover)}
.bt-files-dir[data-foldable]:focus-visible{background:var(--bt-hover);outline:none}
.bt-files-chev{display:grid;place-items:center;flex:none;width:14px;height:14px;color:var(--bt-ink-3)}
.bt-files-chev svg{display:block}
.bt-files-row>svg{display:block;flex:none;color:var(--bt-ink-3)}
.bt-files-dir>svg{color:var(--bt-ink-2)}
.bt-files-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--bt-ink-2);font-family:var(--bt-mono,ui-monospace,Menlo,monospace);font-size:13px;line-height:20px}
.bt-files-dir .bt-files-name{color:var(--bt-ink);font-weight:500}
.bt-files-count{flex:none;margin-left:6px;color:var(--bt-ink-3);font-size:12px;line-height:16px;white-space:nowrap;font-variant-numeric:tabular-nums}
.bt-files-size{margin-left:auto;padding-left:8px;color:var(--bt-ink-3);font-size:12px;line-height:16px;font-variant-numeric:tabular-nums;white-space:nowrap;font-family:var(--bt-mono,ui-monospace,Menlo,monospace)}
.bt-files-none{margin:0;padding:10px 8px 12px;color:var(--bt-ink-2);font-size:13px;line-height:20px}
.bt-files-side{display:flex;flex-direction:column;gap:12px;min-width:0;min-height:0;overflow-y:auto;scrollbar-width:thin}
.bt-files-stray,.bt-files-laws{flex:none;padding:14px 16px;border-radius:12px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line-2)}
.bt-files-stray{display:flex;flex-direction:column;flex:1 0 auto}
.bt-files-stray h2,.bt-files-laws h2{display:flex;align-items:center;gap:8px;margin:0 0 6px;color:var(--bt-ink-2);font-size:12px;line-height:16px;font-weight:500}
.bt-files-badge{display:inline-grid;place-items:center;min-width:20px;height:20px;padding:0 6px;border-radius:999px;background:var(--bt-warn);color:var(--bt-main);font-size:12px;font-weight:600;font-variant-numeric:tabular-nums}
.bt-files-badge[data-zero]{background:var(--bt-active);color:var(--bt-ink-2)}
.bt-files-stray ul{margin:0;padding:0;list-style:none}
.bt-files-stray li{display:grid;grid-template-columns:minmax(0,1fr) auto;grid-template-rows:auto auto;gap:2px 10px;align-items:start;padding:11px 0;border-top:1px solid var(--bt-line)}
.bt-files-stray li:first-child{border-top:0}
.bt-files-stray li b{grid-area:1/1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--bt-ink);font-size:13px;line-height:20px;font-weight:500}
.bt-files-stray li button{grid-area:1/2;align-self:center}
.bt-files-where{grid-area:2/1/3/3;color:var(--bt-ink-2);font-size:12px;line-height:18px}
.bt-files-path{word-break:keep-all;overflow-wrap:normal}
.bt-files-said{flex:none;margin:0;padding:7px 10px;border-radius:8px;background:var(--bt-hover);color:var(--bt-ink-2);font-size:12px;line-height:17px}
.bt-files-laws ul{margin:0;padding:0;list-style:none;color:var(--bt-ink);font-size:13px;line-height:20px}
.bt-files-laws li{padding:3px 0 3px 14px;position:relative}
.bt-files-laws li::before{content:"·";position:absolute;left:2px;color:var(--bt-ink-3)}
/* 知识库: the rail and the list fill the page body; the list scrolls in place. */
.bt-notes{display:grid;grid-template-columns:172px minmax(0,1fr);gap:18px;height:100%;min-height:0;box-sizing:border-box;padding-bottom:16px;min-width:0}
.bt-notes-kinds{display:flex;flex-direction:column;gap:2px;min-height:0;padding:8px;border-radius:12px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line-2);overflow-y:auto;scrollbar-width:thin}
.bt-notes-kinds button{display:flex;align-items:center;justify-content:space-between;gap:8px;flex:none;height:32px;padding:0 10px;border:0;border-radius:8px;background:transparent;color:var(--bt-ink-2);font:inherit;font-size:13px;cursor:pointer}
.bt-notes-kinds button:hover{background:var(--bt-hover);color:var(--bt-ink)}
.bt-notes-kinds button[aria-pressed=true]{background:var(--bt-active);color:var(--bt-ink);font-weight:500}
.bt-notes-kind{display:flex;align-items:center;gap:8px;min-width:0;overflow:hidden;white-space:nowrap}
.bt-notes-n{flex:none;color:var(--bt-ink-3);font-size:12px;font-variant-numeric:tabular-nums}
.bt-notes-dot{flex:none;width:6px;height:6px;border-radius:50%;background:var(--bt-ink-3)}
.bt-notes-dot[data-kind=rule]{background:var(--bt-accent)}
.bt-notes-dot[data-kind=exp]{background:var(--bt-green)}
.bt-notes-dot[data-kind=ref]{background:var(--bt-warn)}
.bt-notes-dot[data-kind=all]{visibility:hidden}
.bt-notes-list{display:flex;flex-direction:column;min-width:0;min-height:0;padding:14px 16px 8px;border-radius:12px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line-2)}
.bt-notes-search{flex:none;width:100%;margin:0 0 8px}
.bt-notes-scroll{flex:1;min-height:0;overflow-y:auto;scrollbar-width:thin;padding-bottom:8px}
.bt-notes-list ul{margin:0;padding:0;list-style:none}
.bt-notes-list li{border-top:1px solid var(--bt-line)}
.bt-notes-list li:first-child{border-top:0}
.bt-notes-row{display:flex;align-items:center;gap:8px;width:100%;min-height:40px;padding:8px;border:0;border-radius:8px;background:transparent;color:var(--bt-ink);font:inherit;text-align:left;cursor:pointer}
.bt-notes-row:hover{background:var(--bt-hover)}
.bt-notes-row b{min-width:0;flex:1;font-size:13px;line-height:18px;font-weight:400;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-notes-row[aria-expanded=true] b{font-weight:500}
.bt-notes-meta{flex:none;color:var(--bt-ink-3);font-size:12px;line-height:16px;white-space:nowrap}
.bt-notes-text{margin:0;padding:0 8px 10px 22px;color:var(--bt-ink-2);font-size:13px;line-height:20px}
`

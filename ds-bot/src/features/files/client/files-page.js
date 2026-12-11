// The file library: the folders the team already works in, as a tree. A file that is
// not in one of those places is not invented here; the side stays empty until the
// host can name one. The layout follows the prototype's FilesTool
// (removed from the repository on 2026-12-10).
import { createElement as h, useState } from 'react'
import { useFeature, FeatureOff } from '../../../client/features.js'
import { ChevronDownIcon, ChevronRightIcon, FolderIcon } from '../../../client/icons.js'
import { t } from '../../../client/i18n.js'

const partsOf = path => String(path).split(/[/\\]/u).filter(part => part !== '')

// The team folder plus every folder the roster already names, without a duplicate path.
export function placesOf(info) {
  const folders = Array.isArray(info?.folders) ? info.folders.filter(folder => typeof folder?.path === 'string' && folder.path !== '') : []
  const team = typeof info?.team === 'string' ? info.team : ''
  if (team !== '' && !folders.some(folder => folder.path === team)) {
    const name = partsOf(team).at(-1) || team
    return [{ path: team, title: name }, ...folders]
  }
  return folders
}

const ensureDir = (nodes, name, path) => {
  let node = nodes.find(child => child.kind === 'dir' && child.path === path)
  if (node === undefined) {
    node = { kind: 'dir', name, path, children: [] }
    nodes.push(node)
  }
  return node
}

// One tree for the paths the host returned. A folder is a directory node; nothing
// inside it is listed, because this page does not read the disk.
export function placeTree(folders) {
  const root = []
  for (const folder of folders) {
    const parts = partsOf(folder.path)
    let nodes = root
    let path = ''
    for (const part of parts) {
      path = path ? `${path}/${part}` : part
      nodes = ensureDir(nodes, part, path).children
    }
  }
  return root
}

export function filterTree(nodes, query) {
  const needle = query.trim().toLowerCase()
  if (needle === '') return nodes
  return nodes.reduce((shown, node) => {
    if (node.name.toLowerCase().includes(needle)) {
      shown.push(node)
      return shown
    }
    const children = filterTree(node.children, needle)
    if (children.length > 0) shown.push({ ...node, children })
    return shown
  }, [])
}

const folderCount = node => {
  const children = node.children.length
  if (children === 0) return ''
  return t('{count} folders', { count: children })
}

const RULES = [
  'One kind of file, one place.',
  'A Bot never deletes: it names what is out of place and puts it back when asked.',
  'What it is not sure about, it asks first.',
]

function Rows({ nodes, depth, folded, onFold, filtering }) {
  return nodes.map(node => {
    const open = !folded[node.path]
    const count = filtering ? '' : folderCount(node)
    return h('div', { key: node.path, className: 'bt-files-group' },
      h('button', {
        type: 'button',
        className: 'bt-files-row bt-files-dir',
        style: { paddingLeft: `${depth * 18}px` },
        'aria-expanded': node.children.length > 0 ? open : undefined,
        onClick: node.children.length > 0 ? () => onFold(node.path) : undefined,
      },
        h('span', { className: 'bt-files-chev', 'aria-hidden': true }, node.children.length > 0 ? (open ? h(ChevronDownIcon) : h(ChevronRightIcon)) : null),
        h(FolderIcon),
        h('span', { className: 'bt-files-name' }, node.name),
        count ? h('span', { className: 'bt-files-count' }, count) : null),
      open && node.children.length > 0 ? h(Rows, { nodes: node.children, depth: depth + 1, folded, onFold, filtering }) : null)
  })
}

function FilesViewInner({ info }) {
  const [query, setQuery] = useState('')
  const [folded, setFolded] = useState({})
  const places = placesOf(info)
  const tree = filterTree(placeTree(places), query)
  const onFold = path => setFolded(old => ({ ...old, [path]: !old[path] }))
  return h('div', { className: 'bt-files' },
    h('section', { className: 'bt-files-tree' },
      h('input', {
        type: 'search', className: 'bt-input bt-files-search', value: query,
        placeholder: t('Search the files'), 'aria-label': t('Search the files'),
        onChange: event => { setQuery(event.target.value); setFolded({}) },
      }),
      h('div', { className: 'bt-files-tree-body' },
        places.length === 0
          ? h('p', { className: 'bt-files-none' }, t('No folder is set yet.'))
          : tree.length === 0
            ? h('p', { className: 'bt-files-none' }, t('No file matches.'))
            : h(Rows, { nodes: tree, depth: 0, folded, onFold, filtering: query.trim() !== '' }))),
    h('div', { className: 'bt-files-side' },
      h('section', { className: 'bt-files-stray' },
        h('h2', null, t('Not in place'), h('span', { className: 'bt-files-badge', 'data-zero': '' }, '0')),
        h('p', { className: 'bt-mod-note' }, t('Everything is in place.'))),
      h('section', { className: 'bt-files-laws' },
        h('h2', null, t('The rules')),
        h('ul', null, RULES.map(text => h('li', { key: text }, t(text)))))))
}

export const FILES_CSS = `
.bt-files{display:grid;grid-template-columns:minmax(0,1.35fr) minmax(0,1fr);gap:18px;height:100%;min-height:0;box-sizing:border-box;min-width:0}
.bt-files-tree,.bt-files-stray,.bt-files-laws{min-width:0;border-radius:12px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line-2)}
.bt-files-tree{display:flex;flex-direction:column;min-height:0;padding:14px 12px 8px}
.bt-files-search{flex:none;width:100%;margin:0 0 10px}
.bt-files-tree-body{flex:1;min-height:0;overflow:auto;scrollbar-width:thin}
.bt-files-none,.bt-files-laws li,.bt-files-stray p{color:var(--bt-ink-3);font-size:13px;line-height:18px}
.bt-files-row{display:flex;align-items:center;gap:8px;width:100%;min-height:28px;padding-top:2px;padding-bottom:2px;padding-right:8px;border:0;border-radius:8px;background:transparent;color:var(--bt-ink);font:inherit;text-align:left;cursor:pointer}
.bt-files-row:hover{background:var(--bt-hover)}
.bt-files-chev{flex:none;display:flex;width:14px;height:14px;color:var(--bt-ink-3)}
.bt-files-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bt-files-count{margin-left:auto;flex:none;color:var(--bt-ink-3);font-size:12px}
.bt-files-side{display:flex;flex-direction:column;gap:12px;min-height:0}
.bt-files-stray,.bt-files-laws{padding:14px 16px}
.bt-files-stray h2,.bt-files-laws h2{display:flex;align-items:center;gap:8px;margin:0 0 8px;font-size:14px;line-height:20px;font-weight:600}
.bt-files-badge{display:inline-flex;align-items:center;justify-content:center;min-width:18px;height:18px;padding:0 5px;border-radius:999px;background:var(--bt-hover);color:var(--bt-ink-3);font-size:11px;font-weight:600}
.bt-files-badge[data-zero]{background:transparent}
.bt-files-laws ul{margin:0;padding-left:18px}
.bt-files-laws li+li{margin-top:6px}
@media (max-width:800px){.bt-files{grid-template-columns:minmax(0,1fr)}}
`

// Feature plugin anbot:files (t232): switched off, it shows a short note instead.
export function FilesView(props) {
  return useFeature('anbot:files') ? h(FilesViewInner, props) : h(FeatureOff, { name: '文件与工作区' })
}

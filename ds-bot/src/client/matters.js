// The workbench's first screen (t195/t202/t203): 「我的事项」 in the Bunny 工作台 style.
// Cards are the team's hand-offs grouped by project, each one plain sentence saying what is
// done and who it waits on; a 资料 strip of file thumbnails; 已结束 folded; and Anbot's own
// problem list. Data comes from the host (matters-view.js); nothing here is made up.
import { createElement as h, useEffect, useState } from 'react'
import { t } from './i18n.js'
import { relativeShort } from './text.js'

function GroupHead({ label, count }) {
  return h('div', { className: 'bt-my-group-head' },
    h('h2', null, label),
    h('span', { className: 'bt-my-group-count' }, '· ' + count))
}

function Card({ title, sentence, at, done }) {
  return h('article', { className: 'bt-my-card', 'data-done': done ? 'true' : undefined },
    title ? h('div', { className: 'bt-my-card-title' }, title) : null,
    h('div', { className: 'bt-my-card-line' },
      h('p', { className: 'bt-my-card-say' }, sentence),
      at ? h('span', { className: 'bt-my-card-ago' }, relativeShort(at)) : null))
}

function Thumb({ file }) {
  const ext = (file.name.split('.').pop() ?? '').toUpperCase()
  return h('div', { className: 'bt-my-thumb', title: file.path },
    h('div', { className: 'bt-my-thumb-page' },
      h('span', { className: 'bt-my-thumb-ext' }, ext),
      h('span', { className: 'bt-my-thumb-lines' }, file.lines ? file.lines + ' 行' : '')),
    h('span', { className: 'bt-my-thumb-name' }, file.name))
}

function Folded({ label, count, children }) {
  const [open, setOpen] = useState(false)
  return h('section', { className: 'bt-my-folded' },
    h('button', { type: 'button', className: 'bt-my-fold', 'aria-expanded': open, onClick: () => setOpen(value => !value) },
      h('span', null, label + ' · ' + count),
      h('span', { className: 'bt-my-fold-chev', 'aria-hidden': true }, open ? '▾' : '▸')),
    open ? children : null)
}

export function MattersView({ roster, actions, onModules }) {
  const [data, setData] = useState(null)
  const revision = roster?.revision
  useEffect(() => {
    let stop = false
    const load = () => Promise.resolve(actions?.matters?.())
      .then(value => { if (!stop && value) setData(value) })
      .catch(() => { if (!stop) setData(value => value ?? { cards: [], files: [], problems: [] }) })
    load()
    // Some test harnesses run the client without timers; the view then loads once.
    const timer = typeof globalThis.setInterval === 'function' ? globalThis.setInterval(load, 5000) : null
    return () => { stop = true; if (timer !== null) globalThis.clearInterval(timer) }
  }, [revision])
  const cards = data?.cards ?? []
  const active = cards.filter(card => !card.ended)
  const ended = cards.filter(card => card.ended)
  const files = data?.files ?? []
  const problems = data?.problems ?? []
  const problemsOpen = problems.filter(item => !item.done)
  const problemsDone = problems.filter(item => item.done)
  return h('div', { className: 'bt-matters bt-my' },
    h('header', { className: 'bt-matters-head' },
      h('h1', null, t('My matters')),
      h('button', { type: 'button', className: 'bt-matters-modules', onClick: onModules }, t('Modules')),
      typeof actions?.openPlugins === 'function'
        ? h('button', { type: 'button', className: 'bt-matters-modules', onClick: () => actions.openPlugins() }, t('Plugins'))
        : null),
    h('section', { className: 'bt-my-group' },
      h(GroupHead, { label: 'Anbot 项目', count: active.length }),
      active.length === 0
        ? h('p', { className: 'bt-my-quiet' }, '暂无动态')
        : active.map(card => h(Card, { key: card.id, title: card.title, sentence: card.sentence, at: card.at }))),
    files.length === 0 ? null : h('section', { className: 'bt-my-group' },
      h(GroupHead, { label: '资料', count: files.length }),
      h('div', { className: 'bt-my-thumbs' }, files.map(file => h(Thumb, { key: file.path, file })))),
    ended.length === 0 ? null : h(Folded, { label: '已结束', count: ended.length },
      h('div', { className: 'bt-my-cards' }, ended.map(card => h(Card, { key: card.id, title: card.title, sentence: card.sentence, at: card.at, done: true })))),
    problems.length === 0 ? null : h('section', { className: 'bt-my-group' },
      h(GroupHead, { label: 'Anbot 问题清单', count: problemsOpen.length }),
      h('ol', { className: 'bt-my-problems' }, problemsOpen.map(item => h('li', { key: item.id, className: 'bt-my-problem' },
        h('span', { className: 'bt-my-problem-no' }, item.id),
        h('span', { className: 'bt-my-problem-title' }, item.title),
        h('span', { className: 'bt-my-problem-status' }, item.status)))),
      problemsDone.length === 0 ? null : h(Folded, { label: '已解决', count: problemsDone.length },
        h('ol', { className: 'bt-my-problems' }, problemsDone.map(item => h('li', { key: item.id, className: 'bt-my-problem', 'data-done': 'true' },
          h('span', { className: 'bt-my-problem-no' }, item.id),
          h('span', { className: 'bt-my-problem-title' }, item.title)))))))
}

export const MATTERS_CSS = `
.bt-my{display:flex;flex-direction:column;gap:6px}
.bt-my-group{margin-top:18px}
.bt-my-group-head{display:flex;align-items:baseline;gap:6px;margin:0 0 10px}
.bt-my-group-head h2{margin:0;font-size:14px;line-height:20px;font-weight:600;color:var(--bt-ink)}
.bt-my-group-count{color:var(--bt-ink-3);font-size:13px}
.bt-my-quiet{margin:0;padding:14px 16px;border-radius:12px;background:var(--bt-card);color:var(--bt-ink-3);font-size:13px}
.bt-my-card{display:flex;flex-direction:column;gap:4px;margin:0 0 8px;padding:12px 14px;border-radius:12px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line)}
.bt-my-card[data-done]{opacity:.72}
.bt-my-card-title{font-size:14px;line-height:20px;font-weight:600;color:var(--bt-ink)}
.bt-my-card-line{display:flex;align-items:baseline;gap:12px}
.bt-my-card-say{flex:1;min-width:0;margin:0;font-size:13px;line-height:19px;color:var(--bt-ink-2)}
.bt-my-card-ago{flex:none;color:var(--bt-ink-3);font-size:12px}
.bt-my-thumbs{display:flex;flex-wrap:wrap;gap:12px}
.bt-my-thumb{display:flex;flex-direction:column;gap:6px;width:112px}
.bt-my-thumb-page{display:flex;flex-direction:column;justify-content:flex-end;gap:2px;height:84px;padding:8px;border-radius:10px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line)}
.bt-my-thumb-ext{font-size:11px;font-weight:600;color:var(--bt-ink-3)}
.bt-my-thumb-lines{font-size:11px;color:var(--bt-ink-3)}
.bt-my-thumb-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;color:var(--bt-ink-2)}
.bt-my-folded{margin-top:16px}
.bt-my-fold{display:flex;align-items:center;gap:6px;padding:4px 0;border:0;background:transparent;color:var(--bt-ink-2);font:inherit;font-size:13px;cursor:pointer}
.bt-my-problems{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:6px}
.bt-my-problem{display:grid;grid-template-columns:28px minmax(0,1fr);gap:2px 8px;padding:10px 12px;border-radius:12px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line)}
.bt-my-problem-no{grid-row:span 2;color:var(--bt-ink-3);font-size:12px;line-height:20px}
.bt-my-problem-title{font-size:13px;line-height:20px;color:var(--bt-ink)}
.bt-my-problem-status{grid-column:2;font-size:12px;line-height:17px;color:var(--bt-ink-3);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.bt-my-problem[data-done] .bt-my-problem-title{color:var(--bt-ink-2)}
`

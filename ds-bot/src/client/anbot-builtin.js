import { createElement as h } from 'react'

// Anbot's own features, listed read-only on the Plugins page under 「Anbot 内置」 (t224/t229).
// Nothing here can be switched off, so listing them cannot break the app.
export const ANBOT_BUILTIN = [
  ['team', '团队与负责人', 'Chief、负责人和专业 Bot 的分工，专业 Bot 显示在它所属的负责人下面。'],
  ['matters', '派活与事项', '把事情拆成事项往下派，做完把结果交回。'],
  ['my-matters', '我的事项', '右边栏看自己派出的事项、进度和资料，可以收起来。'],
  ['memory', '记忆', '记住你的偏好和以前的事情，下次接着用。'],
  ['skills', '技能', '按需给 Bot 配技能，Bot 之间也可以互相帮忙配。'],
  ['reply', '回复展示', '对话里过程和结果怎么显示，默认只显示简短的一行。'],
  ['notify', '通知', '决定哪些回复会提醒你。'],
  ['details', '详情与检查', '看一个 Bot 的详情、权限和工作文件夹。'],
  ['files', '文件与工作区', '管理工作文件夹和里面的文件。'],
  ['self-repair', '自我修复', '发现问题后自己检查并修好。'],
]

export function registerAnbotBuiltin(ctx) {
  return ANBOT_BUILTIN.map(([id, label, desc], order) => ctx.slots.inject('plugins.item', () => ctx.slots.register({
    name: 'plugins.item', id: 'anbot-builtin-' + id, order: 100 + order, label: () => label,
  }, props => (props.view === 'summary' ? desc : null))))
}

// The Plugins page puts every plugins.item card in one 「内置插件配置」 group.
// Move Anbot's own cards into a group of their own titled 「Anbot 内置」.
export function installBuiltinGroup(doc = globalThis.document) {
  if (!doc || typeof MutationObserver === 'undefined') return () => {}
  const regroup = () => {
    const group = doc.querySelector('[data-plugin-group="basic"]')
    if (!group) return
    const list = group.querySelector('ul')
    const mine = [...(list ? list.children : [])].filter(li => (li.getAttribute('data-plugin-item') || '').startsWith('anbot-builtin-'))
    if (mine.length === 0) return
    let own = group.parentElement ? group.parentElement.querySelector(':scope > [data-plugin-group="anbot-builtin"]') : null
    if (!own) {
      own = doc.createElement('section')
      own.className = group.className
      own.setAttribute('data-plugin-scope', 'global')
      own.setAttribute('data-plugin-group', 'anbot-builtin')
      const head = group.querySelector('[class*="groupHead"]')
      const headClone = head ? head.cloneNode(false) : doc.createElement('div')
      const title = head ? head.querySelector('h3') : null
      const h3 = title ? title.cloneNode(false) : doc.createElement('h3')
      h3.textContent = 'Anbot 内置'
      headClone.appendChild(h3)
      own.appendChild(headClone)
      const ul = doc.createElement('ul')
      ul.className = list.className
      own.appendChild(ul)
      group.after(own)
    }
    const ul = own.querySelector('ul')
    for (const li of mine) ul.appendChild(li)
  }
  const observer = new MutationObserver(() => regroup())
  observer.observe(doc.body, { childList: true, subtree: true })
  regroup()
  return () => observer.disconnect()
}

// A read-only section for Anbot's own Plugins settings page.
export function AnbotBuiltinSection() {
  return h('section', { className: 'bt-plg-section', 'data-anbot-builtin': '' },
    h('div', { className: 'bt-plg-sec-head' }, h('h3', null, 'Anbot 内置')),
    h('div', { className: 'bt-anbot-builtin-list' },
      ANBOT_BUILTIN.map(([id, label, desc]) => h('div', { key: id, className: 'bt-anbot-builtin-row' },
        h('div', { className: 'bt-anbot-builtin-name' }, label),
        h('div', { className: 'bt-anbot-builtin-desc' }, desc)))))
}

export const ANBOT_BUILTIN_CSS = [
'.bt-anbot-builtin-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px 28px}',
'.bt-anbot-builtin-row{padding:8px 0;border-bottom:.5px solid var(--bt-line,rgba(255,255,255,.08))}',
'.bt-anbot-builtin-name{font-size:13px;line-height:18px;font-weight:600;color:var(--bt-ink)}',
'.bt-anbot-builtin-desc{font-size:12px;line-height:17px;color:var(--bt-ink-2,rgba(255,255,255,.6));margin-top:2px}',
].join('\n')

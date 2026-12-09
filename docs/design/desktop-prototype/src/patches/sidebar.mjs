// The pyramid column, as a patch on the real sidebar (ds-bot/src/features/sidebar/client/sidebar.js).
// The build writes the patched file to .build/proto-sidebar.js and bundles that, so the
// prototype's column is the real component plus the changes below, and porting the
// design back is applying the same changes to the real file.
//
// Every step names the text it anchors on and fails the build when the real file no
// longer has it, so a drift in the plugin is noticed here and not in the browser.

const swap = (source, from, to, what) => {
  if (!source.includes(from)) throw new Error(`sidebar patch: the real file no longer has ${what}`)
  return source.replace(from, () => to)
}
const between = (source, start, end, to, what) => {
  const a = source.indexOf(start)
  const b = a < 0 ? -1 : source.indexOf(end, a)
  if (a < 0 || b < 0) throw new Error(`sidebar patch: the real file no longer has ${what}`)
  return source.slice(0, a) + to + source.slice(b)
}

const ENTRIES = `// A fixed entry of the column: a page of the main area. The column never grows with the
// modules; they live on 工作台, which is one of these.
function SideEntry({ rail, active, icon, label, onClick }) {
  return h('button', {
    type: 'button', className: rail ? 'bt-side-dex rail' : 'bt-side-dex', onClick,
    'aria-label': rail ? label : undefined, title: rail ? label : undefined, 'aria-current': active ? 'page' : undefined,
  }, h('span', { className: 'bt-side-dex-ic', 'aria-hidden': true }, icon), rail ? null : h('span', { className: 'bt-side-dex-label' }, label))
}
const GridIcon = () => h('svg', { width: 16, height: 16, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinejoin: 'round', 'aria-hidden': true },
  h('rect', { x: 3.5, y: 3.5, width: 5.5, height: 5.5, rx: 1.2 }), h('rect', { x: 11, y: 3.5, width: 5.5, height: 5.5, rx: 1.2 }),
  h('rect', { x: 3.5, y: 11, width: 5.5, height: 5.5, rx: 1.2 }), h('rect', { x: 11, y: 11, width: 5.5, height: 5.5, rx: 1.2 }))
const PhoneIcon = () => h('svg', { width: 18, height: 18, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
  h('rect', { x: 5.5, y: 2.5, width: 9, height: 15, rx: 2 }), h('path', { d: 'M8.5 14.5h3' }))
const LinkIcon = () => h('svg', { width: 12, height: 12, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', 'aria-hidden': true },
  h('path', { d: 'M8.5 11.5l3-3M9.3 6.6l1-1a2.8 2.8 0 0 1 4 4l-1 1M10.7 13.4l-1 1a2.8 2.8 0 0 1-4-4l1-1' }))
const PersonIcon = () => h('svg', { width: 18, height: 18, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', 'aria-hidden': true },
  h('circle', { cx: 10, cy: 7, r: 3.2 }), h('path', { d: 'M3.8 17a6.2 6.2 0 0 1 12.4 0' }))
// The column's fixed entries, in order: every module sits behind the first one.
function SideEntries({ rail, active, actions }) {
  const entry = (id, label, icon) => h(SideEntry, { key: id, rail, active: active === id, icon, label, onClick: () => actions.selectPanel(id) })
  return h(Fragment, null,
    entry('workbench', t('Workbench'), h(GridIcon)),
    entry('schedules', t('Automation'), h(ClockIcon)),
    entry('dex', t('Dex'), h(DexIcon)),
    entry('plugins', t('Plugins'), h(PlugIcon)))
}
// The pyramid, read from the roster: Anbot on top, the leads it runs, and the professional
// Bots folded under the lead that owns them (\`managers[0]\`, else who created them).
const tierOf = (roster, bot) => (bot.id === roster.mainBotId ? 'anbot' : isMainOf(roster, bot.id) ? 'lead' : 'pro')
const ownerOf = (roster, bot) => bot.managers?.[0] ?? (roster.byId[bot.createdBy] ? bot.createdBy : roster.mainBotId)
function pyramidOf(roster) {
  const leads = roster.bots.filter(bot => tierOf(roster, bot) === 'lead')
  const pros = roster.bots.filter(bot => tierOf(roster, bot) === 'pro' && bot.archived !== true)
  return { leads, prosOf: id => pros.filter(bot => ownerOf(roster, bot) === id), direct: pros.filter(bot => ownerOf(roster, bot) === roster.mainBotId) }
}
function TierLabel({ children, count }) {
  return h('div', { className: 'bt-tier-label' }, h('span', null, children), count === undefined ? null : h('span', { className: 'bt-tier-count' }, count))
}
// A lead and the professional Bots it owns: the row, its fold, and the children on a guide line.
function LeadBlock({ lead, pros, open, onToggle, rowProps, markedUnread }) {
  return h('div', { className: 'bt-lead', 'data-open': open ? 'true' : 'false' },
    h(BotRow, { ...rowProps, bot: lead, grade: lead.grade, note: leadLine(lead.id), marked: markedUnread[lead.id] === true }),
    pros.length > 0
      ? h('button', {
        type: 'button', className: 'bt-lead-chev', 'aria-expanded': open, onClick: onToggle,
        'aria-label': t(open ? 'Collapse {name}' : 'Expand {name}', { name: lead.name }),
      }, h('span', { className: 'bt-tier-count' }, pros.length), h(ChevronRightIcon))
      : null,
    h('div', { className: 'bt-kids', inert: open ? undefined : true, 'aria-hidden': open ? undefined : true },
      h('div', { className: 'bt-kids-in' }, pros.map(bot => h(BotRow, { key: bot.id, ...rowProps, bot, compact: true, grade: bot.grade, marked: markedUnread[bot.id] === true })))))
}
// The person's seat in the foot: their name, and the menu that opens above it.
function AccountSeat({ actions }) {
  const [open, setOpen] = useState(false)
  const [box, setBox] = useState(null)
  const button = useRef(null)
  const tick = useViewport(open)
  const name = actions.accountName?.() ?? '小林'
  const anchor = () => {
    const rect = button.current?.getBoundingClientRect()
    if (rect) setBox({ left: rect.left, top: rect.top })
  }
  useLayoutEffect(() => { if (open) anchor() }, [open, tick])
  return h(Fragment, null,
    h('button', {
      ref: button, type: 'button', className: 'bt-account-seat', 'aria-label': t('Account'), title: t('Account'),
      'aria-haspopup': 'menu', 'aria-expanded': open, onClick: () => { if (!open) anchor(); setOpen(value => !value) },
    },
      h('span', { className: 'bt-account-face', 'aria-hidden': true }, h(PersonIcon)),
      h('span', { className: 'bt-account-name' }, name)),
    open && box ? h(AccountMenu, { box, name, actions, onClose: () => setOpen(false) }) : null)
}
// The gear opens Settings; what it used to list (models, connectors, usage) is a page in there.
function SettingsSeat({ actions }) {
  return h('button', { type: 'button', className: 'bt-account', 'aria-label': t('Settings'), title: t('Settings'), onClick: () => actions.openSettings('overview') },
    h('span', { className: 'bt-you', 'aria-hidden': true }, h(GearIcon)))
}

`

const TOP_AND_FOOT = `  const top = wideContent
    ? h('div', { className: 'bt-side-top' },
        h('span', { className: 'bt-brand' }, h(BrandName)),
        h('button', { type: 'button', className: 'bt-round', 'aria-label': t('Search'), title: t('Search'), onClick: () => actions.openPalette() }, h(SearchIcon)),
        h('button', { type: 'button', className: 'bt-round bt-side-collapse', 'aria-label': t('Collapse sidebar'), title: t('Collapse sidebar'), onClick: onToggle }, h(SidebarIcon)))
    : h('div', { className: 'bt-rail-top' },
        h('button', { type: 'button', className: 'bt-round bt-side-collapse', 'aria-label': t('Collapse sidebar'), title: t('Collapse sidebar'), onClick: onToggle }, h(SidebarIcon)),
        main ? h(BotRow, { ...rowProps, bot: main, marked: markedUnread[main.id] === true }) : roster.ready ? null : bootFailed ? h(BootFailed, { actions }) : h('div', { className: 'bt-hint' }, t('Setting up your Main Bot…')),
        h(SideEntries, { rail: true, active: activePanel, actions }),
        h('span', { className: 'bt-rail-sep', 'aria-hidden': true }))
  // The foot: the account on the left, the phone and settings on the right.
  const foot = wideContent
    ? h('div', { className: 'bt-leftcol-foot' },
        h(AccountSeat, { actions }),
        h('span', { className: 'bt-foot-spacer' }),
        h('button', { type: 'button', className: 'bt-round', 'aria-label': t('Mobile remote'), title: t('Mobile remote'), 'aria-current': activePanel === 'phone' ? 'page' : undefined, onClick: () => actions.selectPanel('phone') }, h(PhoneIcon)),
        h(SettingsSeat, { actions }))
    : h('div', { className: 'bt-leftcol-foot bt-leftcol-foot-rail' },
        h(AccountSeat, { actions }),
        h('button', { type: 'button', className: 'bt-round', 'aria-label': t('Mobile remote'), title: t('Mobile remote'), 'aria-current': activePanel === 'phone' ? 'page' : undefined, onClick: () => actions.selectPanel('phone') }, h(PhoneIcon)),
        h(SettingsSeat, { actions }))
`

const LIST = `    top,
    wideContent
      ? main ? h(BotRow, { ...rowProps, bot: main, marked: markedUnread[main.id] === true }) : roster.ready ? null : bootFailed ? h(BootFailed, { actions }) : h('div', { className: 'bt-hint' }, t('Setting up your Main Bot…'))
      : null,
    wideContent ? h(SideEntries, { rail: false, active: activePanel, actions }) : null,
    wideContent && roster.readOnly ? h('div', { className: 'bt-hint bt-read-only', role: 'status' }, hostText(roster.readOnly)) : null,
    h('div', { ref: listRef, className: 'bt-list', role: 'region', 'aria-label': t('Bot list') },
      wideContent ? null : main ? h(BotRow, { ...rowProps, bot: main, marked: markedUnread[main.id] === true }) : roster.ready ? null : bootFailed ? h(BootFailed, { actions }) : h('div', { className: 'bt-hint' }, t('Setting up your Main Bot…')),
      wideContent
        ? h(Fragment, null,
          h(TierLabel, { count: pyramid.leads.length }, t('Leads')),
          pyramid.leads.map(lead => h(LeadBlock, {
            key: lead.id, lead, pros: pyramid.prosOf(lead.id), open: openLeads[lead.id] === true, rowProps, markedUnread,
            onToggle: () => setOpenLeads(value => ({ ...value, [lead.id]: value[lead.id] !== true })),
          })),
          pyramid.direct.length > 0 ? h(TierLabel, { count: pyramid.direct.length }, t('Anbot direct')) : null,
          pyramid.direct.map(bot => h(BotRow, { key: bot.id, ...rowProps, bot, compact: true, grade: bot.grade, marked: markedUnread[bot.id] === true })),
          rooms.length > 0 ? h(TierLabel, { count: rooms.length }, t('Group chats')) : null,
          rooms.map(room => renderSidebarEntry({ kind: 'room', item: room }, rowProps, markedUnread)),
          archived.length > 0 ? h(TierLabel, { count: archived.length }, t('Archived')) : null,
          archived.map(bot => h(BotRow, { key: bot.id, ...rowProps, bot, compact: true, marked: false })))
        : h(Fragment, null,
          pyramid.leads.map(lead => h(BotRow, { key: lead.id, ...rowProps, bot: lead, marked: markedUnread[lead.id] === true })),
          pyramid.direct.map(bot => h(BotRow, { key: bot.id, ...rowProps, bot, marked: markedUnread[bot.id] === true })),
          rooms.map(room => renderSidebarEntry({ kind: 'room', item: room }, rowProps, markedUnread)))),
`

export function patchSidebar(source) {
  let out = source.replace(/from '\.\//g, "from '@client/")
  out = "import { leadLine } from '@proto/lead-line.js'\nimport { AccountMenu } from '@proto/account-menu.js'\n" + out
  // The Bot row: a compact form for a professional Bot, and its grade at the end.
  out = swap(out, 'const BotRow = memo(function BotRow({ bot, roster, actions, useSessions, useBotCompletions, useSessionStatus, useSessionRetainInfo, useActivity, useWork, useComputer, wide, marked, onDragStart }) {',
    'const BotRow = memo(function BotRow({ bot, roster, actions, useSessions, useBotCompletions, useSessionStatus, useSessionRetainInfo, useActivity, useWork, useComputer, wide, marked, onDragStart, compact = false, grade, note }) {', 'the BotRow signature')
  out = swap(out, "    type: 'button', className: 'bt-row', 'aria-label': label, 'aria-current': active ? 'page' : undefined,\n    'data-bot-id': id, title: wide ? undefined : bot.name,",
    "    type: 'button', className: compact ? 'bt-row bt-row-compact' : 'bt-row', 'aria-label': label, 'aria-current': active ? 'page' : undefined,\n    'data-bot-id': id, title: wide ? undefined : bot.name,", 'the BotRow button')
  out = swap(out, '  h(BotAvatar, { bot, size: wide ? 36 : 44, state, main }),', '  h(BotAvatar, { bot, size: wide ? (compact ? 26 : 36) : 44, state, main }),', 'the BotRow avatar size')
  out = swap(out, "bot.engine ? h(AgentBadge, { engine: bot.engine }) : null, pinned ? h(PinMark) : null,",
    "bot.engine ? h(AgentBadge, { engine: bot.engine }) : null, (bot.managers?.length ?? 0) > 1 ? h('span', { className: 'bt-pin', title: t('Managed by several leads'), 'aria-label': t('Managed by several leads') }, h(LinkIcon)) : null, pinned ? h(PinMark) : null,", 'the BotRow name line')
  out = swap(out, "  wide && alert && !active ? h('span', { className: 'bt-unread bt-unread-wait', 'aria-hidden': true })",
    "  wide && grade ? h('span', { className: 'bt-grade', 'data-g': grade, role: 'img', 'aria-label': t('Rank {grade}', { grade }) }, grade) : null,\n  wide && alert && !active ? h('span', { className: 'bt-unread bt-unread-wait', 'aria-hidden': true })", 'the BotRow unread mark')
  out = swap(out, '  && a.roster.views === b.roster.views', '  && a.roster.views === b.roster.views\n  && a.compact === b.compact\n  && a.grade === b.grade\n  && a.note === b.note', 'the BotRow comparison')
  // A lead's second line is what its routes say, not the last line of its chat.
  out = swap(out, "    waitLine ? h('span', { className: 'bt-row-preview bt-row-preview-wait' }, waitLine)",
    "    note ? h('span', { className: 'bt-row-preview' }, note)\n      : waitLine ? h('span', { className: 'bt-row-preview bt-row-preview-wait' }, waitLine)", 'the BotRow preview line')
  // The fixed entries, the pyramid and the foot's new parts.
  out = between(out, "// The dex's entry in the team's column", 'export function TeamSidebar(props) {', ENTRIES, 'the DexEntry function')
  // A module's page counts as 工作台 in the column: the entry stays lit while a module is open.
  out = swap(out, "  const dexActive = props.usePanelInfo ? props.usePanelInfo(info => info.activePanelId === 'dex') : false",
    "  const activePanel = props.usePanelInfo ? props.usePanelInfo(info => String(info.activePanelId ?? '').replace(/^module:/, 'workbench') || null) : null", 'the dexActive line')
  out = swap(out, '  const roster = useRoster(value => value)',
    "  const roster = useRoster(value => value)\n  const [openLeads, setOpenLeads] = useState({})\n  const pyramid = useMemo(() => pyramidOf(roster), [roster])", 'the roster line of TeamSidebar')
  // A Bot that was just put under a lead is shown there: that lead's fold opens once.
  out = swap(out, "  const [openLeads, setOpenLeads] = useState({})\n", "  const [openLeads, setOpenLeads] = useState({})\n  const revealLead = props.useUi ? props.useUi(value => value.revealLead) : null\n", 'the open-leads state')
  out = swap(out, "  const pyramid = useMemo(() => pyramidOf(roster), [roster])\n", "  const pyramid = useMemo(() => pyramidOf(roster), [roster])\n  useEffect(() => { if (!revealLead) return; setOpenLeads(value => (value[revealLead] === true ? value : { ...value, [revealLead]: true })) }, [revealLead])\n  const rooms = roster.rooms.filter(room => !room.hidden)\n  const archived = roster.bots.filter(bot => bot.archived === true)\n", 'the pyramid line')
  out = swap(out, '      openSession: id => navigate(actions.openSession, id),',
    `      openSession: id => {
        const bot = roster.byId[id]
        if (bot && id !== roster.mainBotId && isMainOf(roster, id) && typeof actions.openLeadPage === 'function') return navigate(actions.openLeadPage, id)
        if (bot && !isMainOf(roster, id) && typeof actions.openBotCard === 'function') return navigate(actions.openBotCard, id)
        return navigate(actions.openSession, id)
      },`, 'the row open action')
  out = between(out, '  const top = wideContent', "  const content = h('div', { className: wideContent ? 'bt-side' : 'bt-side bt-rail', onKeyDown: typeToSearch },", TOP_AND_FOOT, 'the top and foot blocks')
  out = between(out, '    top,\n    wideContent ? h(DexEntry, { active: dexActive, actions }) : null,', '    foot)', LIST, 'the list block')
  return out
}

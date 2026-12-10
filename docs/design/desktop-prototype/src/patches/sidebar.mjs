// The pyramid column used to be a patch on the real sidebar
// (ds-bot/src/features/sidebar/client/sidebar.js). Every step here named the text it anchored
// on and failed the build when the real file no longer had it, so a drift in the plugin was
// noticed here and not in the browser.
//
// The plugin has since taken the whole design over: `pyramidOf` comes from the host's shared
// left-column rules, the Bot row carries `compact`, `grade` and its lead note, the column has
// the fixed entries (a module page lights 工作台), and the foot's account seat opens the
// account menu. The prototype now renders that file as it is; this step only rewrites its
// imports for the prototype's bundle and checks the parts the prototype's shell relies on
// are still there, so the build still fails here when the plugin moves under it.

const IMPORTS = [
  [/from '\.\//g, "from '@client/"],
  [/from '\.\.\/shared\//g, "from '@client/../shared/"],
]

// What the prototype's shell reads out of the column. A change to any of these is a change the
// prototype has to follow, not something to paper over here.
const REQUIRED = [
  ['export function TeamSidebar(props) {', 'the TeamSidebar export'],
  ['export function LeadBlock({ lead, pros, open, onToggle, rowProps, markedUnread, note, onOpen }) {', 'the LeadBlock export'],
  ["import { pyramidOf } from '@client/../shared/left-column.js'", 'the host pyramid rules'],
  ['bt-tier-label', 'the tier label'],
  ['bt-row-preview', 'the lead note line'],
  ["import { AccountSeat, AccountMenu } from '@client/account-menu.js'", 'the account seat and menu'],
]

export function patchSidebar(source) {
  let out = source
  for (const [from, to] of IMPORTS) out = out.replace(from, to)
  for (const [anchor, what] of REQUIRED) {
    if (!out.includes(anchor)) throw new Error(`sidebar patch: the real file no longer has ${what}`)
  }
  return out
}

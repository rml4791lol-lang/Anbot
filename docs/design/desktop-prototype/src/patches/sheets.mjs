// The sheets the real entry installs, read from the real entry (ds-bot/index.js) at build time.
// The prototype installs the same sheets in the same order, so every real page it opens looks
// as it does in the app, and a sheet added to the entry arrives here without a change.
const EXTRA = {
  // The conversation group and the two sheets installed on their own.
  CONVERSATION_CSS: './styles.js', TURN_ERROR_CSS: './turn-error.js', QUEUE_CSS: './queue-dock.js', ANNOTATION_CSS: './text-annotation.js',
  COMPUTER_CSS: './computer.js', SETTINGS_SHELL_CSS: './settings-shell.js',
  // Pages that carry their own sheet but are reached from Settings.
  SITES_CSS: './sites-page.js', SERVICES_CSS: './services-settings.js',
  // The return sheet, installed on its own, and the tokens it is written with.
  RETURN_TOKENS: './sidebar.js', RETURN_CSS: './sidebar.js',
}

export function sheetsModule(source) {
  const block = source.match(/const SHELL_SHEETS = \[[\s\S]*?\n\s*\]/u)?.[0]
  if (!block) throw new Error('sheets: the real entry no longer has its list of shell sheets')
  const from = {}
  for (const match of source.matchAll(/import \{([^}]+)\} from '(\.\/[^']+)'/g)) {
    for (const name of match[1].split(',').map(part => part.trim().split(' as ')[0]).filter(Boolean)) from[name] = match[2]
  }
  const names = [...new Set([...block.match(/[A-Z][A-Z_]+/g), ...Object.keys(EXTRA)])].filter(name => name !== 'SHELL_SHEETS')
  const byModule = new Map()
  for (const name of names) {
    const path = from[name] ?? EXTRA[name]
    if (!path) throw new Error(`sheets: the real entry no longer imports ${name}`)
    // The column's sheet comes from the patched sidebar, as the column itself does.
    const spec = path === './sidebar.js' ? '@proto-sidebar' : `@client/${path.slice(2)}`
    byModule.set(spec, [...(byModule.get(spec) ?? []), name])
  }
  const imports = [...byModule].map(([spec, list]) => `import { ${list.join(', ')} } from '${spec}'`).join('\n')
  return `${imports}
export ${block}
export const CONVERSATION_SHEETS = [[CONVERSATION_CSS, 'conversation'], [TURN_ERROR_CSS, 'turn-errors'], [QUEUE_CSS, 'queue'], [ANNOTATION_CSS, 'text-annotation']]
export const OWN_SHEETS = [[RETURN_TOKENS + RETURN_CSS, 'return'], [COMPUTER_CSS, 'computer'], [SETTINGS_SHELL_CSS, 'settings-shell'], [SITES_CSS, 'sites'], [SERVICES_CSS, 'services']]
`
}

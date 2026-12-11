// A page of the main area (the phone, schedules, plugins) stays until the shell is
// told to clear it; opening a conversation must clear it first or the click looks dead.
export function leaveMainPanel(ctx) {
  if (ctx?.layout?.panelInfo?.getSnapshot().activePanelId != null) ctx.layout.selectPanel(null)
}

// Whether the main area holds a page under this key. A lead's page and a Bot's card are
// registered a beat after the roster lists the Bot (after a create, a delete, a change of
// Main Bot), and selecting a key that nothing registered throws in DSH.
export function panelRegistered(ctx, key) {
  return ctx?.slots?.entries('main').some(entry => entry.options.key === key) ?? false
}

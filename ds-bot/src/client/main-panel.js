// A page of the main area (the phone, schedules, plugins) stays until the shell is
// told to clear it; opening a conversation must clear it first or the click looks dead.
export function leaveMainPanel(ctx) {
  if (ctx?.layout?.panelInfo?.getSnapshot().activePanelId != null) ctx.layout.selectPanel(null)
}

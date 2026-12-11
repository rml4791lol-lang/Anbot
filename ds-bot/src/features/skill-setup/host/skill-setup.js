// Feature module skill-setup (t235): may one Bot set another Bot's skills (update_bot with skills)?
// Switch: anbot:skill-setup. Off: only a Bot's own update may change its skills.
export const SKILL_SETUP_ID = 'anbot:skill-setup'
export function skillSetupBlocked(rt, bot, caller, args) {
  return Boolean(bot && caller && bot.id !== caller.id && args?.skills !== undefined && rt?.featureEnabled?.(SKILL_SETUP_ID) === false)
}

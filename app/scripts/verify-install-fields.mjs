// What verify-install.mjs compares between the Bot state saved before the swap and the Bots
// that run after it. A version's own logic may change a Bot's skill shortlist (ensureLeadSkill
// adds the lead skill to a Main Bot), so that one is reported with the number of Bots it
// differs on, not compared.
export const STRICT_FIELDS = ['name', 'role', 'avatar', 'instructions', 'model', 'effort', 'workDir', 'directWorkDir', 'capabilities']
export const REPORTED_FIELDS = ['skillShortlist']

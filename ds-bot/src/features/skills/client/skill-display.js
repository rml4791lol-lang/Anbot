// Skill ids and providers keep their old "ds-bot" spelling inside (prompts, folders and the
// catalog refer to them), but the person reads Anbot (t191). Only what is shown changes.
export const skillDisplayName = name => String(name ?? '').replace(/(^|-)ds-bot(?=-|$)/g, (match, lead) => lead + 'anbot')

export const skillDisplayText = text => String(text ?? '')
  .replace(/\bDS[- ]Bot\b/g, 'Anbot')
  .replace(/\bds-bot\b/g, 'anbot')

// Every skill the DS-Bot plugin's own providers serve, and the directory each one
// reads its SKILL.md from. This table is the expected set: a provider that lists a
// name missing here, a name here that no provider lists, or a directory under
// src/host/skills that no entry covers fails test/skill-manifest.test.js.
//
// A provider reads its own row, so a skill cannot drift out of the catalog because
// a preset stopped recommending it; the test also holds every preset to this table.
//
// 'dir' is relative to src/features/skills/host (the Office skills ship outside the feature,
// under src/office).
// The profile's filesystem provider (cordis.patch.yml,
// providerName ds-bot-profile) is not listed: it serves whatever the user installed
// in their own DSH profile, which is not this plugin's set.
export const PROVIDER_SKILLS = {
  'ds-bot-manual': { dir: 'skills', names: ['ds-bot-manual'] },
  'ds-bot-maintenance': { dir: 'skills', names: ['ds-bot-maintenance', 'ds-bot-plugin-dev'] },
  'ds-bot-office': { dir: '../../../office/skills', names: ['office', 'office-tools'] },
  'ds-bot-goal': { dir: 'skills', names: ['goal-grill', 'report-ds-bot-issue'] },
  'anbot-engineering': { dir: 'skills', names: ['anbot-debugging', 'anbot-working-method', 'anbot-workflow-authoring', 'anbot-code-review', 'anbot-ui-review', 'anbot-assets', 'anbot-coordination'] },
  // A lead's Sessions see this one; every other Session does not.
  'anbot-overview': { dir: 'skills', names: ['anbot-overview'] },
  // Only a lead Bot is served this one, and only through its own provider.
  'anbot-leading': { dir: 'skills', names: ['anbot-leading'] },
}

// Read-only by intention: nothing here may be rewritten from a conversation.
export function skillNames(provider) {
  return PROVIDER_SKILLS[provider]?.names ?? []
}

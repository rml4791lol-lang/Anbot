// The built-in professional Bot library, one JSON file per entry under presets/.
// Each entry carries the editable guidance the Create Bot form applies, the name and
// role the form starts from, and the persona shape a Bot made from it wears.
import backendDb from '../../presets/backend-db.json' with { type: 'json' }
import compareSelect from '../../presets/compare-select.json' with { type: 'json' }
import dataAnalysis from '../../presets/data-analysis.json' with { type: 'json' }
import developmentDebug from '../../presets/development-debug.json' with { type: 'json' }
import docsKnowledge from '../../presets/docs-knowledge.json' with { type: 'json' }
import frontend from '../../presets/frontend.json' with { type: 'json' }
import localAgentCollaboration from '../../presets/local-agent-collaboration.json' with { type: 'json' }
import projectCoordination from '../../presets/project-coordination.json' with { type: 'json' }
import proofreading from '../../presets/proofreading.json' with { type: 'json' }
import qa from '../../presets/qa.json' with { type: 'json' }
import release from '../../presets/release.json' with { type: 'json' }
import research from '../../presets/research.json' with { type: 'json' }
import review from '../../presets/review.json' with { type: 'json' }
import selfMaintenance from '../../presets/self-maintenance.json' with { type: 'json' }
import translation from '../../presets/translation.json' with { type: 'json' }
import uiProduct from '../../presets/ui-product.json' with { type: 'json' }
import writing from '../../presets/writing.json' with { type: 'json' }

export const ENGINEERING_PRESET_IDS = [
  'development-debug', 'review', 'ui-product', 'frontend', 'backend-db',
  'qa', 'project-coordination', 'local-agent-collaboration', 'docs-knowledge', 'self-maintenance',
]

const professionalPreset = (preset) => ({
  ...preset,
  instructions: [
    preset.methods,
    `Acceptance criteria:\n${preset.acceptance}`,
    `Expected output:\n${preset.output}`,
  ].join('\n\n'),
})

// Order is the order the Create Bot form and the Main Bot's library list show.
export const botLibrary = [
  developmentDebug, review, uiProduct, frontend, backendDb, qa,
  projectCoordination, localAgentCollaboration, docsKnowledge, selfMaintenance,
  writing, proofreading, research, dataAnalysis, translation, release, compareSelect,
].map(professionalPreset)

export const engineeringPresets = botLibrary.filter(preset => ENGINEERING_PRESET_IDS.includes(preset.id))

export const botLibraryEntry = id => botLibrary.find(entry => entry.id === id)

export const isBuiltinPresetId = id => botLibrary.some(entry => entry.id === id)

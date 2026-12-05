// The second plugin entry of the ds-bot package (same precedent as web-search.js): DSH's
// standard Agent preset loads this row instead of its own Workflow engine. All code lives
// under src/workflow-engine/; this file only declares the plugin.
export { name, inject, apply, AnbotWorkflowEngine, ENGINE_SWITCHES, ENGINE_NAME, VERSION, normalizeConfig, validateMeta } from './src/workflow-engine/index.js'

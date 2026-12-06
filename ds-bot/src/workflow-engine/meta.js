// Ported from @deepseek-ai/dsh-workflow-ptc 0.2.2-rc.5 (MIT), src/meta.ts; see NOTICE.
// Meta arrives as schema-checked JSON data, never evaluated script text.
import { WorkflowError } from '@deepseek-ai/dsh-workflow'

const KNOWN_META_FIELDS = new Set(['name', 'description', 'whenToUse', 'phases'])
const KNOWN_PHASE_FIELDS = ['title', 'detail', 'provider', 'model']

function validateMetaShape(meta) {
  const violations = []
  if (typeof meta !== 'object' || meta === null || Array.isArray(meta)) {
    return { violations: ['meta must be an object'] }
  }
  const record = meta
  for (const key of Object.keys(record)) {
    if (!KNOWN_META_FIELDS.has(key)) violations.push(`meta.${key} is not a recognized field (name/description/whenToUse/phases)`)
  }
  if (typeof record.name !== 'string' || record.name.length === 0) violations.push('meta.name must be a non-empty string')
  if (typeof record.description !== 'string' || record.description.length === 0) violations.push('meta.description must be a non-empty string')
  if (record.whenToUse !== undefined && typeof record.whenToUse !== 'string') violations.push('meta.whenToUse must be a string')
  const phases = []
  if (record.phases !== undefined) {
    if (!Array.isArray(record.phases)) {
      violations.push('meta.phases must be an array')
    } else {
      record.phases.forEach((phase, index) => {
        if (typeof phase !== 'object' || phase === null || Array.isArray(phase)) {
          violations.push(`meta.phases[${index}] must be an object`)
          return
        }
        const entry = phase
        for (const key of Object.keys(entry)) {
          if (!KNOWN_PHASE_FIELDS.includes(key)) violations.push(`meta.phases[${index}].${key} is not a recognized field`)
        }
        if (typeof entry.title !== 'string' || entry.title.length === 0) violations.push(`meta.phases[${index}].title must be a non-empty string`)
        if (entry.detail !== undefined && typeof entry.detail !== 'string') violations.push(`meta.phases[${index}].detail must be a string`)
        if (entry.provider !== undefined && typeof entry.provider !== 'string') violations.push(`meta.phases[${index}].provider must be a string`)
        if (entry.model !== undefined && typeof entry.model !== 'string') violations.push(`meta.phases[${index}].model must be a string`)
        if (violations.length === 0) {
          phases.push({
            title: entry.title,
            ...entry.detail !== undefined ? { detail: entry.detail } : {},
            ...entry.provider !== undefined ? { provider: entry.provider } : {},
            ...entry.model !== undefined ? { model: entry.model } : {},
          })
        }
      })
    }
  }
  if (violations.length > 0) return { violations }
  return {
    violations,
    meta: {
      name: record.name,
      description: record.description,
      ...record.whenToUse !== undefined ? { whenToUse: record.whenToUse } : {},
      ...record.phases !== undefined ? { phases } : {},
    },
  }
}

/**
 * Validate a caller-provided meta value against the WorkflowMeta contract.
 * Throws META_INVALID naming every violation; the returned meta is a normalized
 * copy built from the validated fields, so the engine never aliases the caller's object.
 * @param {unknown} value - the meta data from the start request.
 * @returns {import('@deepseek-ai/dsh-workflow').WorkflowMeta}
 */
export function validateMeta(value) {
  const { meta, violations } = validateMetaShape(value)
  if (meta === undefined) throw new WorkflowError(`invalid meta: ${violations.join('; ')}`, 'META_INVALID')
  return meta
}

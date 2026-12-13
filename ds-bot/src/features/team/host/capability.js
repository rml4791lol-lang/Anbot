// A Bot's capability is the boundary its Sessions run inside. The three Anbot
// presets in cordis.patch.yml declare that boundary; a Session names one of them
// explicitly, so every Bot of a capability shares one DSH Agent preset instead of
// carrying a private copy of the standard rows.
export const CAPABILITIES = ['lead', 'bot', 'lite']

const SHARED_PREFIX = 'anbot-'

export const presetForCapability = capability => (
  CAPABILITIES.includes(capability) ? `${SHARED_PREFIX}${capability}` : undefined
)

export const capabilityFromPreset = (value) => {
  if (typeof value !== 'string' || !value.startsWith(SHARED_PREFIX)) return undefined
  const capability = value.slice(SHARED_PREFIX.length)
  return CAPABILITIES.includes(capability) ? capability : undefined
}

// Main Bots lead. A professional Bot defaults to the Bot boundary; `lite` is only
// taken when a caller asks for it, when the Bot already names the shared preset,
// or when its old private copy was made from DSH's read-only `minimal` preset.
export function capabilityFor({ requested, agentPreset, base, main = false } = {}) {
  if (main) return 'lead'
  if (requested !== undefined) {
    const named = CAPABILITIES.includes(requested) && requested !== 'lead' ? requested : undefined
    if (named !== undefined) return named
  }
  const fromPreset = capabilityFromPreset(agentPreset)
  if (fromPreset === 'lite') return 'lite'
  if (base === 'minimal') return 'lite'
  return 'bot'
}

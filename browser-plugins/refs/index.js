import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { mountBrowserPlugin } from '../../ds-bot/src/features/browser/host/browser/mount.js'
import { id, label, systemPrompt, toolDefs } from '../../ds-bot/src/features/browser/host/browser/refs.js'

export { id, label, systemPrompt, toolDefs }
export const name = 'anbot-browser-refs'

// Standalone DSH mounts this on the Session id. anbot mounts the same tools
// with the Bot id, so a new conversation part keeps the profile.
export function apply(ctx, config = {}) {
  mountBrowserPlugin(ctx, {
    toolDefs,
    defineTool,
    profileRoot: config.profileRoot ?? join(tmpdir(), 'anbot-browser-refs'),
    headless: config.headless !== false,
    playwrightUrl: config.playwrightUrl,
    async keyOf(exec) {
      return config.botId ?? exec.agent?.session?.header?.id ?? exec.agent?.id ?? 'session'
    },
  })
}

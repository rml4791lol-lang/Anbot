import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { mountBrowserPlugin } from '../../ds-bot/src/features/browser/host/browser/mount.js'
import { sessionComplete } from '../../ds-bot/src/features/browser/host/browser/session-model.js'
import { id, label, systemPrompt, toolDefs } from '../../ds-bot/src/features/browser/host/browser/task.js'

export { id, label, systemPrompt, toolDefs }
export const name = 'anbot-browser-task'

export function apply(ctx, config = {}) {
  mountBrowserPlugin(ctx, {
    toolDefs,
    defineTool,
    profileRoot: config.profileRoot ?? join(tmpdir(), 'anbot-browser-task'),
    headless: config.headless !== false,
    playwrightUrl: config.playwrightUrl,
    completeFor: exec => sessionComplete(ctx, exec),
    async keyOf(exec) {
      return config.botId ?? exec.agent?.session?.header?.id ?? exec.agent?.id ?? 'session'
    },
  })
}

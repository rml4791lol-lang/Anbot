#!/usr/bin/env node
// Compatibility shim for `npx -p ds-bot anbot-mcp`: delegates to the unified
// `anbot mcp` stdio bridge while continuing to honor ANBOT_MCP_TOKEN / ANBOT_MCP_URL / --url.
import { main } from './ds-bot-cli.mjs'
import { envValue } from '../src/shared/env.js'

const args = process.argv.slice(2)
const urlFlag = args.indexOf('--url')
if (urlFlag >= 0 && args[urlFlag + 1] === undefined) {
  console.error('anbot-mcp: --url needs a value.')
  process.exit(2)
}

const legacyToken = envValue('ANBOT_MCP_TOKEN')
if (!envValue('ANBOT_API_TOKEN') && legacyToken) {
  process.env.ANBOT_API_TOKEN = legacyToken
}

const rawUrl = urlFlag >= 0 ? args[urlFlag + 1] : envValue('ANBOT_MCP_URL')
const forwarded = ['mcp']
if (rawUrl) {
  const base = String(rawUrl).replace(/\/mcp\/?$/i, '')
  forwarded.push('--endpoint', base)
}
for (let i = 0; i < args.length; i += 1) {
  if (i === urlFlag) { i += 1; continue }
  forwarded.push(args[i])
}

main([process.argv[0], process.argv[1], ...forwarded]).then(code => process.exit(code))

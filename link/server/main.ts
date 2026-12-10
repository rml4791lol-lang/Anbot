import { createFcmForwarder, loadFcmServiceAccount } from './push.ts'
import { startRelayServer } from './server.ts'
import { envValue } from '../../ds-bot/src/shared/env.js'

const env = process.env
const value = (name: string): string | undefined => envValue(name, env)
const number = (name: string): number | undefined => {
  const raw = value(name)
  if (raw === undefined || raw === '') return undefined
  const parsed = Number(raw)
  return Number.isFinite(parsed) ? parsed : undefined
}
const ttlDays = number('ANBOT_LINK_DEVICE_TTL_DAYS')
const mbPerHour = number('ANBOT_LINK_MAX_MB_PER_HOUR')
const fcmRaw = value('ANBOT_LINK_FCM_SERVICE_ACCOUNT')?.trim()
const pushForwarder = fcmRaw ? createFcmForwarder(loadFcmServiceAccount(fcmRaw, value('ANBOT_LINK_FCM_PROJECT_ID'))) : undefined
const allowedRaw = value('ANBOT_LINK_FCM_ALLOWED_HOSTS')
const allowedPushHosts = allowedRaw === undefined
  ? undefined
  : allowedRaw.split(',').map(s => s.trim()).filter(Boolean)

const server = await startRelayServer({
  port: Number(env.PORT ?? 8787),
  host: env.HOST ?? '0.0.0.0',
  dataFile: value('ANBOT_LINK_DATA'),
  webDir: value('ANBOT_LINK_WEB_DIR'),
  trustProxy: value('ANBOT_LINK_TRUST_PROXY') === '1',
  maxSockets: number('ANBOT_LINK_MAX_SOCKETS'),
  maxLinks: number('ANBOT_LINK_MAX_LINKS'),
  maxSocketsPerAddress: number('ANBOT_LINK_MAX_SOCKETS_PER_ADDRESS'),
  maxNewDevicesPerHour: number('ANBOT_LINK_MAX_NEW_DEVICES_PER_HOUR'),
  maxBytesPerHour: mbPerHour === undefined ? undefined : mbPerHour * 1024 * 1024,
  deviceTtlMs: ttlDays === undefined ? undefined : ttlDays * 86_400_000,
  pushForwarder,
  maxPushesPerHour: number('ANBOT_LINK_MAX_PUSHES_PER_HOUR'),
  allowedPushHosts,
})
console.log(`Anbot link Server: ${server.url}`)
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => { void server.close().then(() => process.exit(0)) })
}

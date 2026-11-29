import { startTelemetryServer } from './server.ts'

const env = process.env
const number = (name: string): number | undefined => {
  if (env[name] === undefined || env[name] === '') return undefined
  const parsed = Number(env[name])
  return Number.isFinite(parsed) ? parsed : undefined
}
const adminToken = env.ADMIN_TOKEN?.trim() || undefined
if (adminToken === undefined) {
  console.warn('telemetry: ADMIN_TOKEN is not set, so /v1/summary answers 503')
}

const server = await startTelemetryServer({
  port: Number(env.PORT ?? 8788),
  host: env.HOST ?? '127.0.0.1',
  dataDir: env.TELEMETRY_DATA_DIR ?? './data',
  adminToken,
  summaryDays: number('TELEMETRY_SUMMARY_DAYS'),
  ratePerMinute: number('TELEMETRY_RATE_PER_MINUTE'),
  newIdsPerDay: number('TELEMETRY_NEW_IDS_PER_DAY'),
  newRowsPerDay: number('TELEMETRY_NEW_ROWS_PER_DAY'),
})
console.log(`Anbot telemetry: ${server.url} (data: ${env.TELEMETRY_DATA_DIR ?? './data'})`)
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => { void server.close().then(() => process.exit(0)) })
}

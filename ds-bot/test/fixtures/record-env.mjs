// Records the environment it was started with, then hands over to the fixture
// named after it, so a test can see what a spawned CLI received.
//   record-env.mjs <out.json> <target.mjs> [flags...]
import { appendFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const [out, target, ...flags] = process.argv.slice(2)
// Each process appends: a test can see which start saw which variables.
const watched = key => key.startsWith('S1_') || key === 'DEEPSEEK_API_KEY'
appendFileSync(out, `${JSON.stringify(Object.entries(process.env).filter(([key]) => watched(key)))}` + '\n')
process.argv = [process.argv[0], target, ...flags]
await import(pathToFileURL(target).href)

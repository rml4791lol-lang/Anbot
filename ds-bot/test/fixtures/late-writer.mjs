// Stands in the tests for a write the host dispatched before the test ended: waits a moment,
// then creates the directory it was given and one file in it. Run as a worker with
// workerData set to that directory.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { workerData } from 'node:worker_threads'

// Long enough to land while a removal is still going through the files.
Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150)
mkdirSync(workerData, { recursive: true })
writeFileSync(join(workerData, 'late.json'), 'x')

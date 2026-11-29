// node:child_process with one seam: every spawn is counted, so a test can see how often the
// swap script was started. The module itself comes from the real builtin, loaded by path so the
// test hook does not route it back here.
import { createRequire } from 'node:module'

const real = createRequire(import.meta.url)('child_process')

export const spawned = []

// The swap script is counted, never really started: a detached bash over a test's fake bundle
// would outlive the test.
export const spawn = (command, args) => {
  spawned.push([command, ...(Array.isArray(args) ? args : [])])
  return { unref() {}, on() {} }
}

export const { exec, execFile, execFileSync, execSync, fork, spawnSync, ChildProcess } = real

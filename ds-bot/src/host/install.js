// Running a vendor's own installer for an optional extra. The command is fixed
// data in extras.js, never built from user input, and it runs without a shell so
// nothing in it can be re-interpreted. Output is kept short and never logged
// whole: an installer can print a token.
import { execFile } from 'node:child_process'
import { findExecutable } from './local-agents/discover.js'

const TIMEOUT_MS = 5 * 60_000
const OUTPUT_KEPT = 2_000

/**
 * Runs `[program, ...args]` to completion. `find` and `run` are injectable so a
 * test never runs a real global install on the machine testing it.
 * @param {string[]} command
 * @returns {Promise<{ output: string }>} the tail of what it printed
 */
export async function runInstall(command, { timeout = TIMEOUT_MS, find = findExecutable, run = execFile } = {}) {
  const [program, ...args] = command
  const name = args.at(-1) ?? program
  const file = find(program)
  if (file === undefined) throw new Error(`${program} is not installed on this computer, so ${name} cannot be installed from here.`)
  return new Promise((resolve, reject) => {
    run(file, args, { timeout, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
      const output = `${stdout ?? ''}${stderr ?? ''}`.trim().slice(-OUTPUT_KEPT)
      if (error !== null) {
        reject(Object.assign(new Error(`${program} could not install ${name}: ${output.split('\n').slice(-3).join(' ')}`), { cause: error }))
        return
      }
      resolve({ output })
    })
  })
}

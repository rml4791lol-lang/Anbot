import { rmSync } from 'node:fs'

// A host's last state or ledger write can land just after the test body returns. The
// write finishes in a few milliseconds, but a loaded CI runner can stall it; Node waits
// retryDelay * attempt between tries, so 20 tries 50 ms apart cover about ten seconds
// before reporting a home that is still being written to. ENOTEMPTY, EBUSY and EPERM
// are retried by rmSync itself.
export function removeHome(dir) {
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
}

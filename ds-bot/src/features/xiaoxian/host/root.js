// Task spaces belong to the team, so they sit in Anbot's home beside memory and avatars.
// ANBOT_XIAOXIAN_DIR points them elsewhere, which is what the tests use.
import { join } from 'node:path'

export function xiaoxianRoot(rt) {
  return process.env.ANBOT_XIAOXIAN_DIR || join(rt.home ?? process.cwd(), 'xiaoxian')
}

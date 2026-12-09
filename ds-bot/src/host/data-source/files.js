// Writes a file whole: to a temporary name beside it, then renamed into place. A reader
// never sees half of it, and an interrupted write leaves the file it was replacing.
import { randomBytes } from 'node:crypto'
import { mkdir, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { replaceFile } from '../../features/files/host/files.js'

export async function writeWhole(path, text) {
  const folder = dirname(path)
  await mkdir(folder, { recursive: true })
  // The temporary name sits next to the file and never looks like a record.
  const temp = join(folder, `.${basename(path).slice(0, 32)}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`)
  try {
    await writeFile(temp, text, 'utf8')
    await replaceFile(temp, path)
  } catch (error) {
    await unlink(temp).catch(() => {})
    throw error
  }
}

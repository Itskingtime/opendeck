import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { log } from '../log'

/** Reads a JSON file. A missing file gives the fallback; a file that does not parse gives the fallback and a warning in the log. */
export async function readJson<T>(file: string, fallback: T): Promise<T> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') log.warn(`Could not read ${file}:`, (e as Error).message)
    return fallback
  }
  try {
    return JSON.parse(text) as T
  } catch {
    log.warn(`${file} is not valid JSON; using the default instead.`)
    return fallback
  }
}

const chains = new Map<string, Promise<void>>()

async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(from, to)
      return
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      // Windows: antivirus or the search indexer can hold the target for a moment.
      if ((code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') || attempt >= 4) throw e
      await new Promise((r) => setTimeout(r, 25 * (attempt + 1)))
    }
  }
}

/** Writes `<file>.tmp` and renames it over the target. Writes to the same file never overlap: they run one after the other. */
export function writeJsonAtomic(file: string, data: unknown): Promise<void> {
  const previous = chains.get(file) ?? Promise.resolve()
  const next = previous.then(async () => {
    await mkdir(dirname(file), { recursive: true })
    const tmp = `${file}.tmp`
    await writeFile(tmp, JSON.stringify(data, null, 2), 'utf8')
    await renameWithRetry(tmp, file)
  })
  const settled = next.catch(() => {})   // one failed write must not block the next one
  chains.set(file, settled)
  void settled.then(() => { if (chains.get(file) === settled) chains.delete(file) })
  return next
}

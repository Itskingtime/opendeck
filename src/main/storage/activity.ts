import { appendFile, mkdir, readdir, readFile } from 'node:fs/promises'
import type { ActivityEntry } from '@shared/types'
import { redact } from '../env'
import { dataPath } from '../paths'

const FILE = /^activity-\d{4}-\d{2}-\d{2}\.jsonl$/
const cut = (s: string): string => redact(s).slice(0, 500)

function today(): string {
  const d = new Date()
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** One line per tool call in data/logs/activity-YYYY-MM-DD.jsonl; args and result are cut to 500 characters and redacted. */
export async function appendActivity(entry: ActivityEntry): Promise<void> {
  await mkdir(dataPath('logs'), { recursive: true })
  const line = JSON.stringify({ ...entry, args: cut(entry.args), result: cut(entry.result) })
  await appendFile(dataPath('logs', `activity-${today()}.jsonl`), line + '\n', 'utf8')
}

/** The newest entries first, reading today's file and then earlier days. */
export async function listActivity(limit: number): Promise<ActivityEntry[]> {
  let names: string[]
  try {
    names = (await readdir(dataPath('logs'))).filter((n) => FILE.test(n)).sort().reverse()
  } catch {
    return []
  }
  const out: ActivityEntry[] = []
  for (const name of names) {
    const lines = (await readFile(dataPath('logs', name), 'utf8')).split('\n').filter(Boolean).reverse()
    for (const line of lines) {
      try {
        out.push(JSON.parse(line) as ActivityEntry)
      } catch {
        // skip a line that is damaged
      }
      if (out.length >= limit) return out
    }
  }
  return out
}

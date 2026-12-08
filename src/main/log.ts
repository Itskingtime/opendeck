import { appendFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { inspect } from 'node:util'
import { redact } from './env'
import { dataPath } from './paths'

type Level = 'INFO' | 'WARN' | 'ERROR'

function text(part: unknown): string {
  if (typeof part === 'string') return part
  if (part instanceof Error) return part.message
  return inspect(part, { depth: 3, breakLength: Infinity })
}

function write(level: Level, parts: unknown[]): void {
  const line = `${new Date().toISOString()} ${level} ${parts.map((p) => redact(text(p))).join(' ')}`
  console.log(line)
  try {
    const file = dataPath('logs', 'app.log')
    mkdirSync(dirname(file), { recursive: true })
    appendFileSync(file, line + '\n')
  } catch {
    // logging must never break the app
  }
}

/** Log only through this module: every part is redacted before it is written. */
export const log = {
  info: (...parts: unknown[]): void => write('INFO', parts),
  warn: (...parts: unknown[]): void => write('WARN', parts),
  error: (...parts: unknown[]): void => write('ERROR', parts)
}

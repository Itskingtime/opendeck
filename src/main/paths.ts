import { existsSync, mkdirSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'

// No electron import here: this module also runs under vitest.
export let APP_ROOT = process.cwd()
/** Where packages with files read at run time live: inside an installed app that is `app.asar.unpacked` (OD §7.2). */
export let MODULES_ROOT = APP_ROOT
export let DATA_DIR = process.env.DSD_DATA_DIR ? resolve(process.env.DSD_DATA_DIR) : join(APP_ROOT, 'data')

/**
 * Call once at startup. DATA_DIR = DSD_DATA_DIR (tests only), else `installedDataDir` (the installed app passes
 * %APPDATA%\OpenDeck), else <appRoot>\data (running from source). It is created if missing.
 */
export function initPaths(appRoot: string, installedDataDir?: string): void {
  APP_ROOT = resolve(appRoot)
  MODULES_ROOT = APP_ROOT.replace(/app\.asar$/i, 'app.asar.unpacked')
  DATA_DIR = process.env.DSD_DATA_DIR ? resolve(process.env.DSD_DATA_DIR) : installedDataDir ? resolve(installedDataDir) : join(APP_ROOT, 'data')
  if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true })
}

export function dataPath(...p: string[]): string {
  return join(DATA_DIR, ...p)
}

/** Absolute path inside DATA_DIR to a relative path with forward slashes. */
export function toRel(abs: string): string {
  return relative(DATA_DIR, abs).split(sep).join('/')
}

/** Relative path (forward slashes) to an absolute path inside DATA_DIR. */
export function fromRel(rel: string): string {
  return assertInsideData(join(DATA_DIR, ...rel.split('/')))
}

/** Returns the resolved path, or throws a one-line error when it is not inside DATA_DIR. */
export function assertInsideData(abs: string): string {
  const p = resolve(abs)
  const norm = (s: string): string => (process.platform === 'win32' ? s.toLowerCase() : s)
  const root = norm(DATA_DIR)
  const q = norm(p)
  if (q !== root && !q.startsWith(root + sep)) throw new Error('That path is outside the data folder.')
  return p
}

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import type { EnvStatus, KeyName, KeySource } from '@shared/types'

type KeyPair = { deepseek: string | null; openrouter: string | null }
const NONE: KeyPair = { deepseek: null, openrouter: null }

let fileKeys: KeyPair = { ...NONE }      // from .env (only when the app runs from source)
let savedKeys: KeyPair = { ...NONE }     // from data/keys.json (the setup screen and Settings > Keys)
let keys: KeyPair = { ...NONE }          // what the app uses
let cfg = {
  defaultModel: 'deepseek/deepseek-v4.1-flash', model: 'deepseek-flash', reasonerModel: 'deepseek-v4-pro',
  baseUrl: 'https://api.deepseek.com', openrouterBaseUrl: 'https://openrouter.ai/api/v1'
}
const clean = (v: string | undefined): string | null => (v ?? '').trim() || null
const url = (v: string | undefined, d: string): string => (v?.trim() || d).replace(/\/+$/, '')

/** A saved key wins over .env; the test flags win over both. */
function combine(): void {
  keys = { deepseek: savedKeys.deepseek ?? fileKeys.deepseek, openrouter: savedKeys.openrouter ?? fileKeys.openrouter }
  if (process.env.DSD_TEST_FAKE_KEY === '1') keys = { deepseek: 'sk-invalid-test-key-0000', openrouter: 'sk-or-invalid-test-key-0000' }   // tests only
  if (process.env.DSD_TEST_NO_KEY === '1') keys = { ...NONE }                                                                              // tests only
}

/**
 * Reads `<appRoot>\.env` when `readFile` is true (the app runs from source). The installed app passes false: it has no
 * .env, its keys come from the setup screen. DSD_TEST_IGNORE_ENV_FILE=1 (tests only) also skips the file.
 */
export function loadEnv(appRoot: string, o: { readFile: boolean } = { readFile: true }): void {
  const file = join(appRoot, '.env')
  const use = o.readFile && process.env.DSD_TEST_IGNORE_ENV_FILE !== '1' && existsSync(file)
  const vars = use ? parseEnv(readFileSync(file, 'utf8')) : {}
  fileKeys = { deepseek: clean(vars.DEEPSEEK_API_KEY), openrouter: clean(vars.OPENROUTER_API_KEY) }
  const model = vars.DEEPSEEK_MODEL?.trim() || 'deepseek-flash'
  cfg = {
    // With a .env nothing changes. Without one a new user has only an OpenRouter key, so the default is an OpenRouter model.
    defaultModel: vars.DEFAULT_MODEL?.trim() || (use ? model : 'deepseek/deepseek-v4.1-flash'),
    model,
    reasonerModel: vars.DEEPSEEK_REASONER_MODEL?.trim() || 'deepseek-v4-pro',
    baseUrl: url(vars.DEEPSEEK_BASE_URL, 'https://api.deepseek.com'),
    openrouterBaseUrl: url(vars.OPENROUTER_BASE_URL, 'https://openrouter.ai/api/v1')
  }
  combine()
}

/** Called at start-up and after every change on the setup screen or in Settings > Keys. */
export function setSavedKeys(k: KeyPair): void {
  savedKeys = { deepseek: clean(k.deepseek ?? undefined), openrouter: clean(k.openrouter ?? undefined) }
  combine()
}

export function getDeepSeekKey(): string | null { return keys.deepseek }
export function getOpenRouterKey(): string | null { return keys.openrouter }
export function getEnvConfig() { return cfg }
function source(name: KeyName): KeySource {
  if (!keys[name]) return 'none'
  return savedKeys[name] ? 'saved' : 'env'
}
export function getEnvStatus(): EnvStatus {
  return {
    hasKey: !!(keys.deepseek || keys.openrouter), hasDeepSeekKey: !!keys.deepseek, hasOpenRouterKey: !!keys.openrouter,
    keySource: { openrouter: source('openrouter'), deepseek: source('deepseek') }, ...cfg
  }
}
/** Hides every key the app knows (saved, from .env, in use), also one that was just replaced. */
const retired = new Set<string>()
export function redact(text: string): string {
  let out = text
  for (const key of [keys.deepseek, keys.openrouter, fileKeys.deepseek, fileKeys.openrouter, savedKeys.deepseek, savedKeys.openrouter, ...retired]) {
    if (key) out = out.split(key).join('[REDACTED_KEY]')
  }
  return out
}
/** Remember a key that is being replaced or removed, so a late error message that quotes it is still hidden. */
export function retireKey(key: string | null): void { if (key) retired.add(key) }

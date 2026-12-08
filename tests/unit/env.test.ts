import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDeepSeekKey, getEnvConfig, getEnvStatus, getOpenRouterKey, loadEnv, redact, retireKey, setSavedKeys } from '../../src/main/env'
import { log } from '../../src/main/log'
import { initPaths } from '../../src/main/paths'

const KEY = 'sk-test-123'
const OR_KEY = 'sk-or-test-456'
const SAVED = 'sk-or-saved-789'

function envDir(text: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsd-unit-'))
  writeFileSync(join(dir, '.env'), text)
  return dir
}
function useEnv(text: string): void {
  loadEnv(envDir(text))
}

describe('env', () => {
  beforeEach(() => useEnv(`DEEPSEEK_API_KEY=${KEY}\nOPENROUTER_API_KEY=${OR_KEY}\n`))
  afterEach(() => {
    delete process.env.DSD_TEST_FAKE_KEY
    delete process.env.DSD_TEST_NO_KEY
    delete process.env.DSD_TEST_IGNORE_ENV_FILE
    setSavedKeys({ openrouter: null, deepseek: null })
  })

  it('getEnvStatus() has no property that contains a key', () => {
    const status = getEnvStatus()
    expect(status).toMatchObject({ hasKey: true, hasDeepSeekKey: true, hasOpenRouterKey: true })
    expect(Object.keys(status).sort()).toEqual([
      'baseUrl', 'defaultModel', 'hasDeepSeekKey', 'hasKey', 'hasOpenRouterKey', 'keySource', 'model', 'openrouterBaseUrl', 'reasonerModel'
    ])
    expect(Object.values(status).some((v) => String(v).includes(KEY) || String(v).includes(OR_KEY))).toBe(false)
    expect(JSON.stringify(status)).not.toContain(KEY)
    expect(JSON.stringify(status)).not.toContain(OR_KEY)
  })

  it('redact() replaces both keys', () => {
    expect(redact(`a ${KEY} b ${OR_KEY} c`)).toBe('a [REDACTED_KEY] b [REDACTED_KEY] c')
  })

  it('reads the two keys separately and trims them', () => {
    useEnv(`DEEPSEEK_API_KEY= ${KEY} \nOPENROUTER_API_KEY=  ${OR_KEY}\n`)
    expect(getDeepSeekKey()).toBe(KEY)
    expect(getOpenRouterKey()).toBe(OR_KEY)
  })

  it('uses the defaults when .env only has a key', () => {
    useEnv(`DEEPSEEK_API_KEY=${KEY}\n`)
    expect(getEnvConfig()).toEqual({
      defaultModel: 'deepseek-flash',
      model: 'deepseek-flash',
      reasonerModel: 'deepseek-v4-pro',
      baseUrl: 'https://api.deepseek.com',
      openrouterBaseUrl: 'https://openrouter.ai/api/v1'
    })
    expect(getOpenRouterKey()).toBeNull()
    expect(getEnvStatus()).toMatchObject({ hasKey: true, hasDeepSeekKey: true, hasOpenRouterKey: false })
  })

  it('reads the model names and base URLs from .env and drops a trailing slash', () => {
    useEnv([
      `DEEPSEEK_API_KEY=${KEY}`, 'DEFAULT_MODEL=a/b', 'DEEPSEEK_MODEL=m1', 'DEEPSEEK_REASONER_MODEL=m2',
      'DEEPSEEK_BASE_URL=https://example.test/v1/', 'OPENROUTER_BASE_URL=https://or.test/api/'
    ].join('\n'))
    expect(getEnvConfig()).toEqual({
      defaultModel: 'a/b', model: 'm1', reasonerModel: 'm2', baseUrl: 'https://example.test/v1', openrouterBaseUrl: 'https://or.test/api'
    })
  })

  it('DEFAULT_MODEL falls back to DEEPSEEK_MODEL, then to deepseek-flash', () => {
    useEnv(`DEEPSEEK_API_KEY=${KEY}\nDEEPSEEK_MODEL=m1\n`)
    expect(getEnvConfig().defaultModel).toBe('m1')
    useEnv(`DEEPSEEK_API_KEY=${KEY}\n`)
    expect(getEnvConfig().defaultModel).toBe('deepseek-flash')
  })

  it('an empty key means that key is missing and redact leaves the text alone', () => {
    useEnv('DEEPSEEK_API_KEY=\nOPENROUTER_API_KEY=\n')
    expect(getDeepSeekKey()).toBeNull()
    expect(getOpenRouterKey()).toBeNull()
    expect(getEnvStatus()).toMatchObject({ hasKey: false, hasDeepSeekKey: false, hasOpenRouterKey: false })
    expect(redact(`a ${KEY} b`)).toBe(`a ${KEY} b`)
  })

  it('a saved key wins over .env, and keySource says where each key comes from', () => {
    expect(getEnvStatus().keySource).toEqual({ openrouter: 'env', deepseek: 'env' })
    setSavedKeys({ openrouter: SAVED, deepseek: null })
    expect([getOpenRouterKey(), getDeepSeekKey()]).toEqual([SAVED, KEY])
    expect(getEnvStatus().keySource).toEqual({ openrouter: 'saved', deepseek: 'env' })
    expect(JSON.stringify(getEnvStatus())).not.toContain(SAVED)
    expect(redact(`${SAVED} ${OR_KEY}`)).toBe('[REDACTED_KEY] [REDACTED_KEY]')     // also the key from .env that is not in use now
  })

  it('readFile: false and DSD_TEST_IGNORE_ENV_FILE=1 act as if there were no .env', () => {
    const dir = envDir(`DEEPSEEK_API_KEY=${KEY}
OPENROUTER_API_KEY=${OR_KEY}
DEFAULT_MODEL=a/b
`)
    const asWithout = (): void => {
      expect([getDeepSeekKey(), getOpenRouterKey()]).toEqual([null, null])
      expect(getEnvStatus().keySource).toEqual({ openrouter: 'none', deepseek: 'none' })
      expect(getEnvConfig().defaultModel).toBe('deepseek/deepseek-v4.1-flash')
    }
    loadEnv(dir, { readFile: false })
    asWithout()
    process.env.DSD_TEST_IGNORE_ENV_FILE = '1'
    loadEnv(dir)
    asWithout()
  })

  it('with no .env the default model is an OpenRouter one', () => {
    loadEnv(mkdtempSync(join(tmpdir(), 'dsd-unit-')))
    expect(getEnvConfig().defaultModel).toBe('deepseek/deepseek-v4.1-flash')
  })

  it('redact() still hides a key after it was retired', () => {
    setSavedKeys({ openrouter: SAVED, deepseek: null })
    retireKey(getOpenRouterKey())
    setSavedKeys({ openrouter: null, deepseek: null })
    expect(redact(`x ${SAVED} y`)).toBe('x [REDACTED_KEY] y')
  })

  it('the test switches give fake keys for both providers, or none', () => {
    process.env.DSD_TEST_FAKE_KEY = '1'
    loadEnv(mkdtempSync(join(tmpdir(), 'dsd-unit-')))
    expect(getDeepSeekKey()).toBe('sk-invalid-test-key-0000')
    expect(getOpenRouterKey()).toBe('sk-or-invalid-test-key-0000')
    expect(redact('x sk-or-invalid-test-key-0000 y')).toBe('x [REDACTED_KEY] y')
    process.env.DSD_TEST_NO_KEY = '1'
    loadEnv(mkdtempSync(join(tmpdir(), 'dsd-unit-')))
    expect([getDeepSeekKey(), getOpenRouterKey()]).toEqual([null, null])
  })

  it('log writes redacted lines to data/logs/app.log and never a key', () => {
    const data = mkdtempSync(join(tmpdir(), 'dsd-unit-'))
    const previous = process.env.DSD_DATA_DIR
    process.env.DSD_DATA_DIR = data
    initPaths(process.cwd())
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      log.info('calling with', KEY, 'now')
      log.error(new Error(`bad ${OR_KEY}`))
      const text = readFileSync(join(data, 'logs', 'app.log'), 'utf8')
      expect(text).not.toContain(KEY)
      expect(text).not.toContain(OR_KEY)
      expect(text.trim().split('\n')).toHaveLength(2)
      expect(text).toMatch(/^\d{4}-\d\d-\d\dT[\d:.]+Z INFO calling with \[REDACTED_KEY\] now\n/)
      expect(text).toContain(' ERROR bad [REDACTED_KEY]')
    } finally {
      spy.mockRestore()
      if (previous === undefined) delete process.env.DSD_DATA_DIR
      else process.env.DSD_DATA_DIR = previous
    }
  })
})

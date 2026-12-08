import { describe, expect, it, vi } from 'vitest'
import { checkKey } from '../../src/main/keyCheck'

const cfg = { baseUrl: 'https://deepseek.test', openrouterBaseUrl: 'https://openrouter.test/api/v1' }
const OR_KEY = 'sk-or-v1-made-up-key-for-unit-tests'
const DS_KEY = 'sk-made-up-key-for-unit-tests'
const answering = (status: number) => vi.fn<typeof fetch>(async () => new Response('{}', { status }))

describe('checkKey', () => {
  it('asks for a key before calling anyone', async () => {
    const fetchImpl = answering(200)
    expect(await checkKey('openrouter', '   ', cfg, fetchImpl)).toEqual({ ok: false, error: 'Paste your OpenRouter key first.' })
    expect(await checkKey('openrouter', 'abc', cfg, fetchImpl)).toEqual({ ok: false, error: "That doesn't look like a key. Copy it again from the provider's site." })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('accepts a key the provider accepts and names the problem otherwise', async () => {
    expect(await checkKey('openrouter', OR_KEY, cfg, answering(200))).toEqual({ ok: true })
    expect(await checkKey('openrouter', OR_KEY, cfg, answering(401))).toEqual({ ok: false, error: 'OpenRouter says this key is not valid.' })
    expect(await checkKey('openrouter', OR_KEY, cfg, answering(500))).toEqual({ ok: false, error: 'OpenRouter answered with error 500. Try again in a minute.' })
    const offline = vi.fn<typeof fetch>(async () => { throw new TypeError('fetch failed') })
    expect(await checkKey('deepseek', DS_KEY, cfg, offline)).toEqual({ ok: false, error: "Can't reach DeepSeek. Check your internet connection." })
  })

  it('sends each key to its own provider only', async () => {
    const fetchImpl = answering(200)
    await checkKey('openrouter', ` ${OR_KEY} `, cfg, fetchImpl)
    await checkKey('deepseek', DS_KEY, cfg, fetchImpl)
    const calls = fetchImpl.mock.calls.map(([target, init]) => [target, (init?.headers as Record<string, string>).Authorization])
    expect(calls).toEqual([
      ['https://openrouter.test/api/v1/key', `Bearer ${OR_KEY}`],
      ['https://deepseek.test/user/balance', `Bearer ${DS_KEY}`]
    ])
  })
})

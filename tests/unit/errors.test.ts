import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { DeepSeekError, httpError, networkError, toOneLine } from '../../src/main/deepseek/errors'
import { loadEnv } from '../../src/main/env'

const KEY = 'sk-test-123'

function useEnv(text: string): void {
  const dir = mkdtempSync(join(tmpdir(), 'dsd-unit-'))
  writeFileSync(join(dir, '.env'), text)
  loadEnv(dir)
}
const reply = (status: number, message = 'details') =>
  httpError(new Response(JSON.stringify({ error: { message } }), { status }))

describe('httpError: the exact PLAN §8.5 messages', () => {
  beforeEach(() => useEnv(`DEEPSEEK_API_KEY=${KEY}\n`))

  it('401', async () => {
    const e = await reply(401, 'Authentication Fails')
    expect(e).toBeInstanceOf(DeepSeekError)
    expect(e.status).toBe(401)
    expect(e.message).toBe('DeepSeek rejected the API key (401). Change it in Settings > Keys.')
  })
  it('402', async () => {
    expect((await reply(402)).message).toBe('Your DeepSeek balance is empty (402). Top up at platform.deepseek.com.')
  })
  it('400 includes the API message', async () => {
    expect((await reply(400, 'bad field')).message).toBe('DeepSeek rejected the request (400): bad field')
  })
  it('422 includes the API message', async () => {
    expect((await reply(422, 'bad value')).message).toBe('DeepSeek rejected a parameter (422): bad value')
  })
  it('429', async () => {
    expect((await reply(429)).message).toBe('DeepSeek rate limit hit (429). Try again in a moment.')
  })
  it('500, 502 and 504 show the status', async () => {
    expect((await reply(500)).message).toBe('DeepSeek server error (500). Try again in a moment.')
    expect((await reply(502)).message).toBe('DeepSeek server error (502). Try again in a moment.')
    expect((await reply(504)).message).toBe('DeepSeek server error (504). Try again in a moment.')
  })
  it('503', async () => {
    expect((await reply(503)).message).toBe('DeepSeek is overloaded (503). Try again in a moment.')
  })
  it('any other status shows the status and the API message', async () => {
    expect((await reply(404, 'nope')).message).toBe('DeepSeek error (404): nope')
  })
  it('a plain-text body is used as the API message', async () => {
    const e = await httpError(new Response('gateway said no', { status: 400 }))
    expect(e.apiMessage).toBe('gateway said no')
  })
  it('the key in an API message comes out as [REDACTED_KEY]', async () => {
    const e = await reply(400, `the key ${KEY} is not valid`)
    expect(e.message).toContain('[REDACTED_KEY]')
    expect(e.message).not.toContain(KEY)
    expect(e.apiMessage).not.toContain(KEY)
  })
  it('the API message is cut to 200 characters and stays on one line', async () => {
    const e = await reply(400, 'x\n'.repeat(300))
    expect(e.apiMessage.length).toBeLessThanOrEqual(200)
    expect(e.message).not.toContain('\n')
  })
})

describe('httpError on OpenRouter', () => {
  beforeEach(() => useEnv(`OPENROUTER_API_KEY=${KEY}\n`))
  const orReply = (status: number, message = 'details') =>
    httpError(new Response(JSON.stringify({ error: { message } }), { status }), 'openrouter')

  it('a 402 names OpenRouter instead of DeepSeek', async () => {
    const e = await orReply(402)
    expect(e.message).toBe('Your OpenRouter credits or key spend limit are used up (402). Check openrouter.ai/settings/keys.')
  })
  it('the 401 text names OPENROUTER_API_KEY (OR §4.3)', async () => {
    expect((await orReply(401)).message).toBe('OpenRouter rejected the API key (401). Change it in Settings > Keys.')
  })
  it('the key in an API message comes out as [REDACTED_KEY]', async () => {
    const e = await orReply(400, `the key ${KEY} is not valid`)
    expect(e.message).toBe('OpenRouter rejected the request (400): the key [REDACTED_KEY] is not valid')
  })
})

describe('networkError and toOneLine', () => {
  it('a stopped request becomes an AbortError', () => {
    const stopped = new AbortController()
    stopped.abort()
    const e = networkError(new Error('x'), stopped.signal, new AbortController().signal)
    expect(e.name).toBe('AbortError')
  })
  it('an idle timeout becomes a timeout error', () => {
    const idle = new AbortController()
    idle.abort()
    const e = networkError(new Error('x'), new AbortController().signal, idle.signal) as DeepSeekError
    expect(e.kind).toBe('timeout')
    expect(e.message).toBe('DeepSeek stopped responding (no data for 2 minutes).')
  })
  it('anything else is a network error with the cause code', () => {
    const cause = Object.assign(new Error('fetch failed'), { cause: { code: 'ENOTFOUND' } })
    const e = networkError(cause, new AbortController().signal, new AbortController().signal) as DeepSeekError
    expect(e.kind).toBe('network')
    expect(e.message).toBe("Can't reach the DeepSeek API (ENOTFOUND). Check your internet connection.")
  })
  it('the OpenRouter label goes into the timeout and network texts', () => {
    const idle = new AbortController()
    idle.abort()
    const timeout = networkError(new Error('x'), new AbortController().signal, idle.signal, 'no data for 2 minutes', 'OpenRouter')
    expect(timeout.message).toBe('OpenRouter stopped responding (no data for 2 minutes).')
    const cause = Object.assign(new Error('fetch failed'), { cause: { code: 'ENOTFOUND' } })
    const network = networkError(cause, new AbortController().signal, new AbortController().signal, undefined, 'OpenRouter')
    expect(network.message).toBe("Can't reach the OpenRouter API (ENOTFOUND). Check your internet connection.")
  })
  it('toOneLine keeps the first line only', () => {
    expect(toOneLine(new Error('first line\nsecond line'))).toBe('first line')
    expect(toOneLine(undefined)).toBe('Something went wrong.')
  })
})

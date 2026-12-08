// Live tests: they call DeepSeek's own API with DEEPSEEK_API_KEY from .env, using DEEPSEEK_MODEL and DEEPSEEK_REASONER_MODEL
// (about a tenth of a cent in total). The OpenRouter calls are in openrouter.test.ts.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import type { ThinkingLevel } from '@shared/types'
import { streamChat, type StreamResult } from '../../src/main/deepseek/client'
import { DeepSeekError } from '../../src/main/deepseek/errors'
import { defaultCaps, listModels } from '../../src/main/deepseek/models'
import { buildChatRequest, type ApiMessage, type ApiTool } from '../../src/main/deepseek/request'
import { getDeepSeekKey, getEnvConfig, loadEnv } from '../../src/main/env'

const root = process.cwd()
loadEnv(root)                                    // read at load time, so the whole file can be skipped when there is no DeepSeek key
const hasKey = getDeepSeekKey() !== null
if (!hasKey) console.log("LIVE: deepseek.test.ts skipped: there is no DEEPSEEK_API_KEY in .env (these cases run against DeepSeek's own API)")
const MSG_401 = 'DeepSeek rejected the API key (401). Change it in Settings > Keys.'
const IMAGE_ERROR = /image|image_url|multimodal|vision|unknown variant/i   // PLAN §12.4
const RED = 'data:image/png;base64,' + readFileSync(join(root, 'tests', 'fixtures', 'generated', 'red.png')).toString('base64')
const noop = { onReasoning() {}, onText() {}, onToolCallStart() {} }

const tool = (name: string, description: string): ApiTool => ({
  type: 'function', function: { name, description, parameters: { type: 'object', properties: {}, required: [] } }
})
const GET_TIME = tool('get_time', 'Get the current time in UTC.')
const TAKE_PHOTO = tool('take_photo', 'Take a photo with the camera.')

function ask(model: string, thinking: ThinkingLevel, messages: ApiMessage[], tools: ApiTool[] = []): Promise<StreamResult> {
  const body = buildChatRequest({ model, thinking, temperature: 1, maxOutputTokens: 1000, messages, tools, caps: defaultCaps(model) })
  return streamChat(body, new AbortController().signal, noop)
}
const image = (text: string): ApiMessage => ({
  role: 'user', content: [{ type: 'text', text }, { type: 'image_url', image_url: { url: RED } }]
})
async function hasVision(model: string): Promise<boolean> {
  return (await listModels()).find((m) => m.id === model)?.vision ?? false
}
const short = (s: string): string => JSON.stringify(s.slice(0, 60))

describe.skipIf(!hasKey)('live API (DeepSeek)', () => {
  beforeAll(() => { loadEnv(root) })

  it('1. listModels() contains the DEEPSEEK_MODEL id', async () => {
    const models = await listModels()
    for (const m of models) console.log(`LIVE: model ${m.id} vision=${m.vision} fromEnv=${m.fromEnv}`)
    expect(models.map((m) => m.id)).toContain(getEnvConfig().model)
  })

  it('2. thinking off answers and reports usage', async () => {
    const r = await ask(getEnvConfig().model, 'off', [{ role: 'user', content: 'Reply with exactly the word pong.' }])
    console.log(`LIVE: thinking off reply ${short(r.text)} prompt_tokens=${r.usage?.prompt_tokens} reasoning chars=${r.reasoning.length}`)
    expect(r.text.toLowerCase()).toContain('pong')
    expect(r.usage?.prompt_tokens ?? 0).toBeGreaterThan(0)
  })

  it('3. thinking low returns reasoning and the right answer', async () => {
    const r = await ask(getEnvConfig().model, 'low', [{ role: 'user', content: 'What is 17*23? Answer with the number only.' }])
    console.log(`LIVE: thinking low reply ${short(r.text)} reasoning chars=${r.reasoning.length}`)
    expect(r.reasoning.length).toBeGreaterThan(0)
    expect(r.text).toContain('391')
  })

  it('4. tool round trip with reasoning_content sent back', async () => {
    const model = getEnvConfig().model
    const user: ApiMessage = { role: 'user', content: 'What time is it in UTC? Use the get_time tool.' }
    const first = await ask(model, 'low', [user], [GET_TIME])
    const call = first.toolCalls[0]
    expect(call?.name).toBe('get_time')
    const assistant: ApiMessage = {
      role: 'assistant', content: first.text || null, reasoning_content: first.reasoning,
      tool_calls: [{ id: call.id, type: 'function', function: { name: call.name, arguments: call.argumentsJson } }]
    }
    const result: ApiMessage = { role: 'tool', tool_call_id: call.id, content: '2026-12-06T12:00:00Z' }
    const second = await ask(model, 'low', [user, assistant, result], [GET_TIME])
    console.log(`LIVE: tool round trip ok. reasoning chars sent back=${first.reasoning.length} reply ${short(second.text)}`)
    expect(second.text).toContain('12')
  })

  it('5. U4: an assistant message with reasoning_content "" (thinking off before) is accepted', async () => {
    const model = getEnvConfig().model
    const history: ApiMessage[] = [
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: 'Hello!', reasoning_content: '' },
      { role: 'user', content: 'Say OK.' }
    ]
    try {
      const r = await ask(model, 'low', history, [GET_TIME])
      console.log(`LIVE: U4 accepted: reasoning_content "" in history works with thinking low. Reply ${short(r.text)}`)
      expect(r.text.length + r.toolCalls.length).toBeGreaterThan(0)
    } catch (e) {
      if (!(e instanceof DeepSeekError) || e.status !== 400 || !/reasoning_content/i.test(e.apiMessage)) throw e
      console.log(`LIVE: U4 rejected with 400 that mentions reasoning_content: ${e.apiMessage}`)
      const r = await ask(model, 'off', history, [GET_TIME])
      console.log(`LIVE: U4 same request with thinking off works. Reply ${short(r.text)}`)
      expect(r.text.length).toBeGreaterThan(0)
    }
  })

  it('6. a wrong key gives the 401 message', async () => {
    process.env.DSD_TEST_FAKE_KEY = '1'
    loadEnv(root)
    try {
      const e = await ask(getEnvConfig().model, 'off', [{ role: 'user', content: 'hi' }]).catch((x: unknown) => x)
      expect(e).toBeInstanceOf(DeepSeekError)
      console.log(`LIVE: wrong key gives status ${(e as DeepSeekError).status}`)
      expect((e as DeepSeekError).message).toBe(MSG_401)
    } finally {
      delete process.env.DSD_TEST_FAKE_KEY
      loadEnv(root)
    }
  })

  it('7. vision: the default model reads an image', async () => {
    const model = getEnvConfig().model
    if (!(await hasVision(model))) { console.log(`LIVE: ${model} has no vision, case 7 skipped`); return }
    const r = await ask(model, 'off', [image('What color is this image? Answer with one word.')])
    console.log(`LIVE: image read, reply ${short(r.text)}`)
    expect(r.text.toLowerCase()).toContain('red')
  })

  it('8. U3: an image inside a tool result', async () => {
    const model = getEnvConfig().model
    if (!(await hasVision(model))) { console.log(`LIVE: ${model} has no vision, case 8 skipped`); return }
    const user: ApiMessage = { role: 'user', content: 'Take a photo with the take_photo tool, then tell me what you see.' }
    const assistant: ApiMessage = {
      role: 'assistant', content: null, reasoning_content: '',
      tool_calls: [{ id: 'call_photo', type: 'function', function: { name: 'take_photo', arguments: '{}' } }]
    }
    const question = 'What color was the photo? One word.'
    const inTool: ApiMessage[] = [
      user, assistant,
      { role: 'tool', tool_call_id: 'call_photo', content: [{ type: 'text', text: 'photo taken' }, { type: 'image_url', image_url: { url: RED } }] },
      { role: 'user', content: question }
    ]
    let detail: string
    try {
      const r = await ask(model, 'off', inTool, [TAKE_PHOTO])
      if (/red/i.test(r.text)) {
        console.log(`LIVE: U3 OK: image parts inside a tool message work. Reply ${short(r.text)}`)
        return
      }
      detail = `the call worked but the reply did not mention red: ${short(r.text)}`
    } catch (e) {
      detail = e instanceof DeepSeekError ? `HTTP ${e.status} ${e.apiMessage}` : String(e)
    }
    console.log(`LIVE: U3 FALLBACK NEEDED: ${detail}`)
    const fallback: ApiMessage[] = [
      user, assistant,
      { role: 'tool', tool_call_id: 'call_photo', content: 'photo taken' },
      { role: 'user', content: [{ type: 'text', text: '[Images from tool results]' }, { type: 'image_url', image_url: { url: RED } }, { type: 'text', text: question }] }
    ]
    const r2 = await ask(model, 'off', fallback, [TAKE_PHOTO])
    console.log(`LIVE: U3 fallback form (text in the tool message, image in a user message) reply ${short(r2.text)}`)
    expect(r2.text.toLowerCase()).toContain('red')
  })

  it('9. an image sent to the reasoner model', async () => {
    const model = getEnvConfig().reasonerModel
    try {
      const r = await ask(model, 'off', [image('What color is this image? Answer with one word.')])
      console.log(`LIVE: U1: reasoner model accepted an image. Reply ${short(r.text)}`)
    } catch (e) {
      expect(e).toBeInstanceOf(DeepSeekError)
      const err = e as DeepSeekError
      console.log(`LIVE: reasoner model rejected the image: HTTP ${err.status} "${err.apiMessage}" | matches the PLAN §12.4 regex: ${IMAGE_ERROR.test(err.apiMessage)}`)
      expect(err.apiMessage).toMatch(IMAGE_ERROR)
    }
  })
})

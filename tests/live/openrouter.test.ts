// Live tests: they call OpenRouter with OPENROUTER_API_KEY from .env (a small fraction of a cent in total).
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { streamChat } from '../../src/main/deepseek/client'
import { DeepSeekError } from '../../src/main/deepseek/errors'
import { defaultCaps, getModelCaps } from '../../src/main/deepseek/models'
import { buildChatRequest, type ApiMessage, type ApiTool } from '../../src/main/deepseek/request'
import { getEnvConfig, getOpenRouterKey, loadEnv } from '../../src/main/env'
import { getCatalog, getCredits, getEndpoints, getRanking, initCatalog } from '../../src/main/openrouter/catalog'
import { detailsToKeep, REASONING_DETAILS_MODE } from '../../src/main/openrouter/reasoning'
import { providerOf } from '../../src/main/providers'
import { pick, TEST_MODELS } from './openrouterModels'

const root = process.cwd()
const MSG_401 = 'OpenRouter rejected the API key (401). Change it in Settings > Keys.'
const noop = { onReasoning() {}, onText() {}, onToolCallStart() {} }

loadEnv(root)                                    // read at load time, so the whole file can be skipped when there is no OpenRouter key
const hasKey = getOpenRouterKey() !== null
if (!hasKey) console.log('LIVE: openrouter.test.ts skipped: there is no OPENROUTER_API_KEY in .env')

const ping = (model: string) => buildChatRequest({
  model, thinking: 'off', temperature: 1, maxOutputTokens: 200, tools: [], caps: defaultCaps(model),
  messages: [{ role: 'user', content: 'Reply with the single word pong.' }]
})

describe.skipIf(!hasKey)('live API (OpenRouter)', () => {
  beforeAll(() => {
    loadEnv(root)
    initCatalog(mkdtempSync(join(tmpdir(), 'dsd-live-')))   // the catalog file goes to a temp folder, never to the real data folder
  })

  it('1. DEFAULT_MODEL answers with thinking off and reports a real cost', async () => {
    const model = getEnvConfig().defaultModel
    expect(providerOf(model), 'DEFAULT_MODEL in .env must be an OpenRouter id (with a "/") for this test').toBe('openrouter')
    const r = await streamChat(ping(model), new AbortController().signal, noop)
    console.log(`LIVE: ${model} replied ${JSON.stringify(r.text.slice(0, 40))}, usage.cost = ${r.usage?.cost}`)
    expect(r.text.toLowerCase()).toContain('pong')
    expect(r.usage?.cost ?? 0).toBeGreaterThan(0)
  })

  it('2. a wrong key gives status 401 and the exact OpenRouter text', async () => {
    process.env.DSD_TEST_FAKE_KEY = '1'
    loadEnv(root)
    try {
      const e = await streamChat(ping(getEnvConfig().defaultModel), new AbortController().signal, noop).catch((x: unknown) => x)
      expect(e).toBeInstanceOf(DeepSeekError)
      console.log(`LIVE: wrong OpenRouter key gives status ${(e as DeepSeekError).status}`)
      expect((e as DeepSeekError).status).toBe(401)
      expect((e as DeepSeekError).message).toBe(MSG_401)
    } finally {
      delete process.env.DSD_TEST_FAKE_KEY
      loadEnv(root)
    }
  })

  it('3. the catalog has at least 200 models, 100 with tools, and DEFAULT_MODEL', async () => {
    const r = await getCatalog(true)
    expect(r.error, 'the catalog could not be loaded').toBeNull()
    const rows = r.models.filter((m) => m.provider === 'openrouter')
    console.log(`LIVE: the catalog has ${rows.length} OpenRouter models, ${rows.filter((m) => m.tools).length} with tools, ${rows.filter((m) => m.vision).length} with pictures`)
    expect(rows.length).toBeGreaterThanOrEqual(200)
    expect(rows.filter((m) => m.tools).length).toBeGreaterThanOrEqual(100)
    expect(rows.map((m) => m.id)).toContain(getEnvConfig().defaultModel)
  })

  it('4. DEFAULT_MODEL has a working provider and one with a speed', async () => {
    const model = getEnvConfig().defaultModel
    const list = await getEndpoints(model)
    for (const e of list) {
      console.log(`LIVE:   ${e.provider} ${e.quantization ?? '-'} up=${e.up} speed=${e.tokPerSec?.p50 ?? '-'} tok/s delay=${e.ttftMs?.p50 ?? '-'} price ${e.price.in}/${e.price.out}`)
    }
    // OR-U1: the unit of the delay. The code assumes milliseconds; a number below 30 here would mean seconds (set LATENCY_UNIT = 's' in catalog.ts).
    console.log(`LIVE: latency p50 raw = ${list.find((e) => e.ttftMs)?.ttftMs?.p50}`)
    expect(list.filter((e) => e.up).length).toBeGreaterThanOrEqual(1)
    expect(list.filter((e) => (e.tokPerSec?.p50 ?? 0) > 0).length).toBeGreaterThanOrEqual(1)
  })

  it('5. the speed ranking lists at least 200 models', async () => {
    const ids = await getRanking('speed')
    console.log(`LIVE: the speed ranking has ${ids.length} ids, first: ${ids.slice(0, 3).join(', ')}`)
    expect(ids.length).toBeGreaterThanOrEqual(200)
  })

  it('6. both accounts answer: this month\'s OpenRouter use and the DeepSeek balance are numbers (OR-U6)', async () => {
    const c = await getCredits()
    console.log(`LIVE: credits ${JSON.stringify(c)}`)
    expect(c.openrouter && 'usedMonth' in c.openrouter ? c.openrouter.usedMonth : NaN).toBeGreaterThanOrEqual(0)
    expect(c.deepseek && 'amount' in c.deepseek ? typeof c.deepseek.amount : String(c.deepseek)).toBe('number')
  })

  // One tool round trip at thinking low: the model calls get_secret, gets the answer, and the thinking of its first reply is sent
  // back the way the app stores it (OR-U2: if a 400 comes, switch REASONING_DETAILS_MODE to 'raw', then 'text', and note which one worked).
  const GET_SECRET: ApiTool = { type: 'function', function: { name: 'get_secret', description: 'Returns the secret word.', parameters: { type: 'object', properties: {}, required: [] } } }
  async function secretWord(model: string): Promise<string> {
    await getCatalog()                                          // the real abilities of the model, as the app loads them before a request
    const caps = getModelCaps(model)
    const user: ApiMessage = { role: 'user', content: 'Call get_secret, then tell me the secret word.' }
    const ask = (messages: ApiMessage[]) => streamChat(
      buildChatRequest({ model, thinking: 'low', temperature: 1, maxOutputTokens: 4000, messages, tools: [GET_SECRET], caps }), new AbortController().signal, noop)
    const first = await ask([user])
    const call = first.toolCalls[0]
    expect(call?.name, `${model} did not call get_secret`).toBe('get_secret')
    const details = detailsToKeep(first.reasoningDetails, first.reasoningPieces)
    console.log(`LIVE: ${model}: mode ${REASONING_DETAILS_MODE}, ${first.reasoningPieces.length} thinking pieces (${first.reasoningDetails.map((d) => d.type).join(', ') || 'none'}), thinking text ${first.reasoning.length} characters, served by ${first.servedBy ?? 'unknown'}`)
    const assistant: ApiMessage = {
      role: 'assistant', content: first.text || null,
      tool_calls: [{ id: call.id, type: 'function', function: { name: call.name, arguments: call.argumentsJson } }],
      ...(details ? { reasoning_details: details } : { reasoning_content: first.reasoning })
    }
    const second = await ask([user, assistant, { role: 'tool', tool_call_id: call.id, content: 'The secret word is tangerine.' }])
    console.log(`LIVE: ${model}: final reply ${JSON.stringify(second.text.slice(0, 80))}`)
    return second.text
  }
  const modelFor = async (name: keyof typeof TEST_MODELS): Promise<string> => pick((await getCatalog()).models, TEST_MODELS[name], name)

  it('7. a model that always thinks (reasoningTools) continues after a tool call with its thinking passed back', async () => {
    expect((await secretWord(await modelFor('reasoningTools'))).toLowerCase()).toContain('tangerine')
  }, 90_000)

  it('8. a Claude model (signatures) continues after a tool call with its thinking passed back', async () => {
    expect((await secretWord(await modelFor('signatures'))).toLowerCase()).toContain('tangerine')
  }, 90_000)

  it('9. DEFAULT_MODEL continues after a tool call with its thinking passed back', async () => {
    expect((await secretWord(getEnvConfig().defaultModel)).toLowerCase()).toContain('tangerine')
  }, 90_000)
})

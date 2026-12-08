import { describe, expect, it } from 'vitest'
import type { ModelCaps } from '@shared/types'
import { defaultCaps } from '../../src/main/deepseek/models'
import { buildChatRequest, type ApiMessage, type ApiTool } from '../../src/main/deepseek/request'

const messages: ApiMessage[] = [{ role: 'user', content: 'hi' }]
const tool: ApiTool = { type: 'function', function: { name: 'get_time', description: 'd', parameters: { type: 'object', properties: {} } } }
const ds: ModelCaps = defaultCaps('m')               // DeepSeek's own API: tools, tool_choice, temperature, thinking (not mandatory)
const or: ModelCaps = defaultCaps('x/m')             // OpenRouter, the same abilities (efforts low, high, max)
const base = { model: 'm', temperature: 0.7, maxOutputTokens: 0, messages, tools: [] as ApiTool[], caps: ds }
const orBase = { ...base, model: 'x/m', caps: or }   // a model id with a "/" goes to OpenRouter
const thinks = (over: Partial<ModelCaps['thinking']>): ModelCaps['thinking'] => ({ supported: true, mandatory: false, efforts: ['low', 'high', 'max'], ...over })

describe('buildChatRequest (DeepSeek API)', () => {
  it('thinking off: disabled, with temperature', () => {
    const b = buildChatRequest({ ...base, thinking: 'off' })
    expect(b.thinking?.type).toBe('disabled')
    expect(b.temperature).toBe(0.7)
    expect(b.reasoning_effort).toBeUndefined()
  })

  it('thinking high: enabled, reasoning_effort high, no temperature', () => {
    const b = buildChatRequest({ ...base, thinking: 'high' })
    expect(b.thinking?.type).toBe('enabled')
    expect(b.reasoning_effort).toBe('high')
    expect('temperature' in b).toBe(false)
  })

  it('low and max are passed on as reasoning_effort', () => {
    expect(buildChatRequest({ ...base, thinking: 'low' }).reasoning_effort).toBe('low')
    expect(buildChatRequest({ ...base, thinking: 'max' }).reasoning_effort).toBe('max')
  })

  it('maxOutputTokens 0 sends no max_tokens, a positive number sends it', () => {
    expect('max_tokens' in buildChatRequest({ ...base, thinking: 'off' })).toBe(false)
    expect(buildChatRequest({ ...base, thinking: 'off', maxOutputTokens: 500 }).max_tokens).toBe(500)
  })

  it('tool_choice is only sent together with tools', () => {
    expect('tools' in buildChatRequest({ ...base, thinking: 'off', toolChoice: 'none' })).toBe(false)
    expect('tool_choice' in buildChatRequest({ ...base, thinking: 'off', toolChoice: 'none' })).toBe(false)
    const withTools = buildChatRequest({ ...base, thinking: 'off', tools: [tool], toolChoice: 'none' })
    expect(withTools.tools).toHaveLength(1)
    expect(withTools.tool_choice).toBe('none')
    expect('tool_choice' in buildChatRequest({ ...base, thinking: 'off', tools: [tool] })).toBe(false)
  })

  it('model and messages are copied as given', () => {
    const b = buildChatRequest({ ...base, thinking: 'off' })
    expect(b.model).toBe('m')
    expect(b.messages).toBe(messages)
  })
})

describe('buildChatRequest (OpenRouter: caps of a model id with a "/")', () => {
  it('thinking off: reasoning disabled, with temperature, no DeepSeek thinking fields', () => {
    const b = buildChatRequest({ ...orBase, thinking: 'off' })
    expect(b.reasoning).toEqual({ enabled: false })
    expect(b.temperature).toBe(0.7)
    expect('thinking' in b).toBe(false)
    expect('reasoning_effort' in b).toBe(false)
  })

  it('thinking levels become reasoning.effort, with no temperature and no DeepSeek thinking fields', () => {
    for (const level of ['low', 'high', 'max'] as const) {
      const b = buildChatRequest({ ...orBase, thinking: level })
      expect(b.reasoning).toEqual({ effort: level })
      expect('temperature' in b).toBe(false)
      expect('thinking' in b).toBe(false)
      expect('reasoning_effort' in b).toBe(false)
    }
  })

  it('tools and max_tokens work the same way', () => {
    const b = buildChatRequest({ ...orBase, thinking: 'low', tools: [tool], maxOutputTokens: 300 })
    expect(b.tools).toHaveLength(1)
    expect(b.max_tokens).toBe(300)
  })

  it('the effort is the model\'s own name for the level (max on a model with xhigh and high only)', () => {
    const caps = { ...or, thinking: thinks({ efforts: ['high', 'xhigh'] }) }
    expect(buildChatRequest({ ...orBase, caps, thinking: 'max' }).reasoning).toEqual({ effort: 'xhigh' })
  })
})

describe('buildChatRequest uses only what the model supports (OR §5.3)', () => {
  it('no tools key when the model has no tools', () => {
    const caps = { ...or, tools: false }
    const b = buildChatRequest({ ...orBase, caps, thinking: 'off', tools: [tool], toolChoice: 'none' })
    expect('tools' in b).toBe(false)
    expect('tool_choice' in b).toBe(false)
  })

  it('no tool_choice when the model does not support it, the tools still go', () => {
    const caps = { ...or, toolChoice: false }
    const b = buildChatRequest({ ...orBase, caps, thinking: 'off', tools: [tool], toolChoice: 'none' })
    expect(b.tools).toHaveLength(1)
    expect('tool_choice' in b).toBe(false)
  })

  it('temperature goes only when thinking is really off and the model takes it', () => {
    expect(buildChatRequest({ ...orBase, thinking: 'off' }).temperature).toBe(0.7)
    expect('temperature' in buildChatRequest({ ...orBase, thinking: 'high' })).toBe(false)
    expect('temperature' in buildChatRequest({ ...orBase, caps: { ...or, temperature: false }, thinking: 'off' })).toBe(false)
  })

  it('a model that always thinks gets the lowest effort for "off" and no temperature', () => {
    const caps = { ...or, thinking: thinks({ mandatory: true, efforts: ['high', 'medium', 'low', 'minimal'] }) }
    const b = buildChatRequest({ ...orBase, caps, thinking: 'off' })
    expect(b.reasoning).toEqual({ effort: 'minimal' })
    expect('temperature' in b).toBe(false)
  })

  it('a model that cannot think gets no reasoning field, and its temperature at every level', () => {
    const caps = { ...or, thinking: thinks({ supported: false, efforts: [] }) }
    for (const level of ['off', 'low', 'max'] as const) {
      const b = buildChatRequest({ ...orBase, caps, thinking: level })
      expect('reasoning' in b).toBe(false)
      expect(b.temperature).toBe(0.7)
    }
  })

  it('a model that thinks but names no efforts gets reasoning.enabled', () => {
    const caps = { ...or, thinking: thinks({ efforts: [] }) }
    expect(buildChatRequest({ ...orBase, caps, thinking: 'high' }).reasoning).toEqual({ enabled: true })
  })
})

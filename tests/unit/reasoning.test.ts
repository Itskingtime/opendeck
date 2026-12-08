import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/settings'
import type { AssistantMessage, Chat, Message, ReasoningDetail, ThinkingCaps, ThinkingLevel, ToolMessage, UserMessage } from '@shared/types'
import { buildApiMessages, estimateTokens } from '../../src/main/agent/context'
import { FOREIGN_THINKING, isForeignThinking400 } from '../../src/main/agent/loop'
import { DeepSeekError } from '../../src/main/deepseek/errors'
import { defaultCaps } from '../../src/main/deepseek/models'
import type { ApiMessage } from '../../src/main/deepseek/request'
import { detailsToKeep, mergeReasoningDetails, reasoningParam } from '../../src/main/openrouter/reasoning'
import { zeroUsage } from '../../src/main/storage/chats'

const caps = (over: Partial<ThinkingCaps> = {}): ThinkingCaps => ({ supported: true, mandatory: false, efforts: ['high', 'medium', 'low', 'minimal'], ...over })

describe('reasoningParam (OR §5.2)', () => {
  const table: [string, ThinkingLevel, ThinkingCaps, ReturnType<typeof reasoningParam>][] = [
    ['off, thinking not mandatory', 'off', caps({ efforts: ['max', 'high', 'low', 'none'] }), { enabled: false }],
    ['off, mandatory: the lowest effort that exists', 'off', caps({ mandatory: true }), { effort: 'minimal' }],
    ['off, mandatory, no minimal: low', 'off', caps({ mandatory: true, efforts: ['high', 'medium', 'low'] }), { effort: 'low' }],
    ['off, mandatory, only high', 'off', caps({ mandatory: true, efforts: ['high'] }), { effort: 'high' }],
    ['off, mandatory, no known effort', 'off', caps({ mandatory: true, efforts: ['max'] }), { enabled: true }],
    ['low, efforts high and medium: medium', 'low', caps({ efforts: ['high', 'medium'] }), { effort: 'medium' }],
    ['low, efforts include low: low', 'low', caps(), { effort: 'low' }],
    ['low, only minimal: minimal', 'low', caps({ efforts: ['minimal', 'high'] }), { effort: 'minimal' }],
    ['high, efforts include high: high', 'high', caps(), { effort: 'high' }],
    ['high, no high: medium', 'high', caps({ efforts: ['medium', 'low'] }), { effort: 'medium' }],
    ['max, efforts high and xhigh: xhigh', 'max', caps({ efforts: ['high', 'xhigh'] }), { effort: 'xhigh' }],
    ['max, efforts include max: max', 'max', caps({ efforts: ['max', 'xhigh', 'high'] }), { effort: 'max' }],
    ['max, only high: high', 'max', caps({ efforts: ['high', 'low'] }), { effort: 'high' }],
    ['high, thinking not supported: no field', 'high', caps({ supported: false, efforts: [] }), undefined],
    ['off, thinking not supported: no field', 'off', caps({ supported: false, efforts: [] }), undefined],
    ['high, supported but no efforts listed: enabled', 'high', caps({ efforts: [] }), { enabled: true }]
  ]
  it.each(table)('%s', (_name, level, thinking, expected) => {
    expect(reasoningParam(level, thinking)).toEqual(expected)
  })
})

describe('mergeReasoningDetails (OR §5.6)', () => {
  it('pieces with the same type and index become one: the text is joined, the last signature is kept', () => {
    const into: ReasoningDetail[] = []
    mergeReasoningDetails(into, [{ type: 'reasoning.text', index: 0, id: 'a', format: 'anthropic-claude-v1', text: 'Let me ' }])
    mergeReasoningDetails(into, [{ type: 'reasoning.text', index: 0, text: 'think', signature: 'sig1' }])
    mergeReasoningDetails(into, [{ type: 'reasoning.text', index: 0, text: '.', signature: 'sig2' }])
    expect(into).toEqual([{ type: 'reasoning.text', index: 0, id: 'a', format: 'anthropic-claude-v1', text: 'Let me think.', signature: 'sig2' }])
  })

  it('another index or type is a separate item, in the order they were first seen', () => {
    const into: ReasoningDetail[] = []
    mergeReasoningDetails(into, [{ type: 'reasoning.text', index: 1, text: 'B1' }, { type: 'reasoning.text', index: 0, text: 'A1' }])
    mergeReasoningDetails(into, [{ type: 'reasoning.text', index: 1, text: 'B2' }, { type: 'reasoning.summary', index: 0, summary: 'S' }])
    expect(into).toEqual([
      { type: 'reasoning.text', index: 1, text: 'B1B2' },
      { type: 'reasoning.text', index: 0, text: 'A1' },
      { type: 'reasoning.summary', index: 0, summary: 'S' }
    ])
  })

  it('a piece without an index counts as index 0', () => {
    const into: ReasoningDetail[] = []
    mergeReasoningDetails(into, [{ type: 'reasoning.text', text: 'a' }, { type: 'reasoning.text', index: 0, text: 'b' }])
    expect(into).toEqual([{ type: 'reasoning.text', text: 'ab' }])
  })

  it('an encrypted piece keeps its data, id and format; null and missing values never overwrite', () => {
    const into: ReasoningDetail[] = []
    mergeReasoningDetails(into, [{ type: 'reasoning.encrypted', index: 0, id: 'e1', format: 'google-gemini-v1', data: 'AAAA', signature: 'sig' }])
    expect(into).toEqual([{ type: 'reasoning.encrypted', index: 0, id: 'e1', format: 'google-gemini-v1', data: 'AAAA', signature: 'sig' }])
    mergeReasoningDetails(into, [{ type: 'reasoning.encrypted', index: 0, id: null, signature: null }])
    expect(into[0]).toMatchObject({ id: 'e1', data: 'AAAA', signature: 'sig' })
  })

  it('the pieces it was given are not changed', () => {
    const piece: ReasoningDetail = { type: 'reasoning.text', index: 0, text: 'x' }
    const into: ReasoningDetail[] = []
    mergeReasoningDetails(into, [piece])
    mergeReasoningDetails(into, [{ type: 'reasoning.text', index: 0, text: 'y' }])
    expect(piece.text).toBe('x')
  })
})

describe('detailsToKeep (OR-U2)', () => {
  const merged: ReasoningDetail[] = [{ type: 'reasoning.text', index: 0, text: 'ab' }]
  const raw: ReasoningDetail[] = [{ type: 'reasoning.text', index: 0, text: 'a' }, { type: 'reasoning.text', index: 0, text: 'b' }]
  it('keeps what the chosen mode says', () => {
    expect(detailsToKeep(merged, raw, 'merged')).toBe(merged)
    expect(detailsToKeep(merged, raw, 'raw')).toBe(raw)
    expect(detailsToKeep(merged, raw, 'text')).toBeUndefined()
  })
  it('keeps nothing when the model sent no thinking', () => {
    expect(detailsToKeep([], [], 'merged')).toBeUndefined()
    expect(detailsToKeep([], [], 'raw')).toBeUndefined()
  })
  it('defaults to the merged mode', () => {
    expect(detailsToKeep(merged, raw)).toBe(merged)
  })
})

describe('buildApiMessages sends thinking back (OR §5.6)', () => {
  const now = '2026-12-07T10:00:00.000Z'
  const DETAILS: ReasoningDetail[] = [
    { type: 'reasoning.text', index: 0, id: 'r1', format: 'anthropic-claude-v1', text: 'I should call the tool.', signature: 'sig-abc' },
    { type: 'reasoning.encrypted', index: 1, id: 'r2', format: 'google-gemini-v1', data: 'ENCRYPTED' }
  ]
  const user = (text: string): UserMessage => ({ role: 'user', id: randomUUID(), createdAt: now, runId: null, text, images: [], files: [], meta: 'normal' })
  const assistant = (model: string, details?: ReasoningDetail[]): AssistantMessage => ({
    role: 'assistant', id: randomUUID(), createdAt: now, runId: null, text: '', reasoning: 'I should call the tool.', model, thinking: 'low', status: 'done',
    finishReason: 'tool_calls', error: null, usage: null, toolCalls: [{ id: 'call_1', name: 'read_file', argumentsJson: '{}' }],
    ...(details ? { reasoningDetails: details } : {})
  })
  const tool = (): ToolMessage =>
    ({ role: 'tool', id: randomUUID(), createdAt: now, runId: null, toolCallId: 'call_1', name: 'read_file', content: 'ok', images: [], isError: false, durationMs: 1 })
  const chatOf = (model: string, messages: Message[]): Chat => ({
    version: 1, id: 'c', title: 't', titleSource: 'auto', projectId: null, pinned: false, createdAt: now, updatedAt: now,
    model, thinking: 'low', messages, summaries: [], runs: [], usage: zeroUsage()
  })
  const sent = async (model: string, messages: Message[]): Promise<ApiMessage> => {
    const out = await buildApiMessages(chatOf(model, messages), DEFAULT_SETTINGS, defaultCaps(model), null, { mode: 'chat', offeredTools: [] })
    return out.find((m) => m.role === 'assistant') as ApiMessage
  }

  it('an OpenRouter model gets its own thinking back, unchanged, and no reasoning_content', async () => {
    const a = await sent('google/x', [user('go'), assistant('google/x', DETAILS), tool()])
    expect(a).toMatchObject({ role: 'assistant', reasoning_details: DETAILS })
    expect(a).not.toHaveProperty('reasoning_content')
    expect((a as { reasoning_details: unknown }).reasoning_details).toEqual(DETAILS)
  })

  it('a message written by another model is sent as reasoning_content only', async () => {
    const a = await sent('google/x', [user('go'), assistant('anthropic/y', DETAILS), tool()])
    expect(a).toMatchObject({ role: 'assistant', reasoning_content: 'I should call the tool.' })
    expect(a).not.toHaveProperty('reasoning_details')
  })

  it('an OpenRouter reply without stored thinking is sent as reasoning_content', async () => {
    const a = await sent('google/x', [user('go'), assistant('google/x'), tool()])
    expect(a).toMatchObject({ reasoning_content: 'I should call the tool.' })
    expect(a).not.toHaveProperty('reasoning_details')
  })

  it('DeepSeek\'s own API always gets reasoning_content', async () => {
    const withDetails = await sent('deepseek-flash', [user('go'), assistant('deepseek-flash', DETAILS), tool()])
    expect(withDetails).toMatchObject({ reasoning_content: 'I should call the tool.' })
    expect(withDetails).not.toHaveProperty('reasoning_details')
    const without = await sent('deepseek-flash', [user('go'), { ...assistant('deepseek-flash'), reasoning: '' }, tool()])
    expect(without).toMatchObject({ reasoning_content: '' })
  })

  it('the token estimate counts the stored thinking like thinking text', () => {
    const base: ApiMessage = { role: 'assistant', content: 'x', reasoning_content: '' }
    const withDetails: ApiMessage = { role: 'assistant', content: 'x', reasoning_details: DETAILS }
    expect(estimateTokens([withDetails])).toBeGreaterThan(estimateTokens([base]))
    expect(estimateTokens([withDetails]) - estimateTokens([base])).toBe(Math.ceil((1 + JSON.stringify(DETAILS).length) / 3) - Math.ceil(1 / 3))
  })
})

describe('OR-U5: a model that will not continue another model\'s tool conversation', () => {
  const e400 = (message: string): DeepSeekError => new DeepSeekError('http', 400, `OpenRouter rejected the request (400): ${message}`, message)
  it('is a 400 that names a signature or a thought, from an OpenRouter model', () => {
    expect(isForeignThinking400(e400('Invalid signature in thinking block'), 'anthropic/y')).toBe(true)
    expect(isForeignThinking400(e400('Function call is missing a thought_signature'), 'google/x')).toBe(true)
  })
  it('is not any other 400, another status, a DeepSeek model or another kind of error', () => {
    expect(isForeignThinking400(e400('messages.1: bad role'), 'google/x')).toBe(false)
    expect(isForeignThinking400(e400('Invalid signature'), 'deepseek-flash')).toBe(false)
    expect(isForeignThinking400(new DeepSeekError('http', 429, 'slow', 'signature'), 'google/x')).toBe(false)
    expect(isForeignThinking400(new Error('signature'), 'google/x')).toBe(false)
  })
  it('has the plan\'s one-line text', () => {
    expect(FOREIGN_THINKING).toBe("This model can't continue a tool conversation started by another model. Start a new chat or switch back.")
  })
})

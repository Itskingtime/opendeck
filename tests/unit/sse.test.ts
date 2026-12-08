import { describe, expect, it } from 'vitest'
import { SseParser } from '../../src/main/deepseek/sse'

function make(): { got: string[]; p: SseParser } {
  const got: string[] = []
  return { got, p: new SseParser((d) => got.push(d)) }
}

describe('SseParser', () => {
  it('two events in one chunk give two calls', () => {
    const { got, p } = make()
    p.push('data: {"a":1}\n\ndata: {"b":2}\n\n')
    expect(got).toEqual(['{"a":1}', '{"b":2}'])
  })

  it('one event split into 3 chunks (one split inside "data:") gives one call with the full JSON', () => {
    const { got, p } = make()
    p.push('da')
    p.push('ta: {"hello":')
    p.push('"world"}\n\n')
    expect(got).toEqual(['{"hello":"world"}'])
  })

  it('handles \\r\\n line endings', () => {
    const { got, p } = make()
    p.push('data: {"a":1}\r\n\r\ndata: {"b":2}\r\n\r\n')
    expect(got).toEqual(['{"a":1}', '{"b":2}'])
  })

  it('": keep-alive" comment lines produce no call', () => {
    const { got, p } = make()
    p.push(': keep-alive\n\n: keep-alive\n\n')
    p.end()
    expect(got).toEqual([])
  })

  it('data: [DONE] is passed on as [DONE]', () => {
    const { got, p } = make()
    p.push('data: [DONE]\n\n')
    expect(got).toEqual(['[DONE]'])
  })

  it('end() flushes a last event that has no blank line after it', () => {
    const { got, p } = make()
    p.push('data: {"last":true}')
    expect(got).toEqual([])
    p.end()
    expect(got).toEqual(['{"last":true}'])
  })

  it('ignores event:, id: and retry: lines', () => {
    const { got, p } = make()
    p.push('event: message\nid: 7\nretry: 100\ndata: {"x":1}\n\n')
    expect(got).toEqual(['{"x":1}'])
  })
})

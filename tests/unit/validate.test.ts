import { describe, expect, it } from 'vitest'
import { TOOL_SCHEMAS } from '../../src/main/tools/schemas'
import { addToolSchema, removeToolSchema, validateArgs } from '../../src/main/tools/validate'

describe('validateArgs', () => {
  it('write_file without content names the missing field', () => {
    expect(validateArgs('write_file', { path: 'a.txt' })).toContain('content')
  })

  it('ask_user with 5 questions is refused', () => {
    const q = (i: number) => ({ id: `q${i}`, question: 'Which?', options: [{ label: 'A' }, { label: 'B' }] })
    expect(validateArgs('ask_user', { questions: [1, 2, 3, 4, 5].map(q) })).not.toBeNull()
    expect(validateArgs('ask_user', { questions: [1, 2, 3, 4].map(q) })).toBeNull()
  })

  it('arguments that are fine give null', () => {
    expect(validateArgs('read_file', { path: 'a.txt', start_line: 5, max_lines: 10 })).toBeNull()
    expect(validateArgs('write_file', { path: 'a.txt', content: '', mode: 'append' })).toBeNull()
    expect(validateArgs('run_shell', { command: 'dir', shell: 'cmd', timeout_seconds: 30, background: true })).toBeNull()
    expect(validateArgs('take_screenshot', {})).toBeNull()
  })

  it('wrong types, ranges and enum values are refused with a one-line text', () => {
    for (const [name, args] of [
      ['read_file', { path: 5 }], ['read_file', { path: 'a', start_line: 0 }], ['read_file', { path: 'a', max_lines: 5000 }],
      ['write_file', { path: 'a', content: 'x', mode: 'replace' }], ['list_folder', { path: 'a', max_entries: 0 }],
      ['fetch_url', { url: 'http://x', max_chars: 10 }], ['web_search', { query: 'x', max_results: 99 }],
      ['computer', { action: 'explode' }], ['update_tasks', { updates: [{ id: '1', status: 'finished' }] }],
      ['set_plan', { tasks: [] }]
    ] as [string, unknown][]) {
      const message = validateArgs(name, args)
      expect(message, `${name} ${JSON.stringify(args)}`).not.toBeNull()
      expect(message).not.toContain('\n')
    }
  })

  it('arguments that are not an object are refused', () => {
    expect(validateArgs('read_file', 'a.txt')).not.toBeNull()
    expect(validateArgs('read_file', null)).not.toBeNull()
  })

  it('a tool without a schema is not validated', () => {
    expect(validateArgs('mcp__x__y', { anything: 1 })).toBeNull()
  })

  it('every built-in tool has a compiled schema', () => {
    for (const t of TOOL_SCHEMAS) expect(validateArgs(t.name, 12345), t.name).not.toBeNull()
  })

  it('addToolSchema adds a schema for a tool, and a schema that does not compile means no validation', () => {
    addToolSchema('mcp__x__echo', { type: 'object', properties: { message: { type: 'string' } }, required: ['message'] })
    expect(validateArgs('mcp__x__echo', {})).toContain('message')
    expect(validateArgs('mcp__x__echo', { message: 'hi' })).toBeNull()
    addToolSchema('mcp__x__echo', { type: 'nonsense-type' })
    expect(validateArgs('mcp__x__echo', {})).toBeNull()
    removeToolSchema('mcp__x__echo')
  })
})

describe('the schemas', () => {
  it('have the exact descriptions of PLAN §11.2 for the tools of the first stages', () => {
    const d = (name: string) => TOOL_SCHEMAS.find((t) => t.name === name)?.description
    expect(d('read_file')).toBe('Read a file. Text files return numbered lines. Images return the image. PDF and DOCX return extracted text.')
    expect(d('write_file')).toBe('Create or overwrite a text file. Creates missing folders.')
    expect(d('web_search')).toBe('Search the web. Returns titles, URLs and snippets. Use fetch_url to read a result.')
    expect(d('fetch_url')).toBe('Download a web page and return its main text as Markdown. Images return the image; PDFs return text.')
  })
  it('names are unique and use only letters, digits, _ and -', () => {
    const names = TOOL_SCHEMAS.map((t) => t.name)
    expect(new Set(names).size).toBe(names.length)
    for (const n of names) expect(n).toMatch(/^[A-Za-z0-9_-]{1,128}$/)
  })
})

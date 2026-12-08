import { describe, expect, it } from 'vitest'
import { fencedBlocks, lastPreviewBlock, previewKindOf } from '../../src/renderer/src/lib/previewDetect'

const html5 = '<html>\n<body>\n<h1>Hi</h1>\n<p>text</p>\n</body>'
const fence = (lang: string, code: string): string => '```' + lang + '\n' + code + '\n```'

describe('fencedBlocks', () => {
  it('lists the closed blocks with their language', () => {
    const md = `Text\n${fence('html', '<p>a</p>')}\nmore\n${fence('python', 'print(1)')}\n${fence('', 'plain')}`
    expect(fencedBlocks(md)).toEqual([
      { language: 'html', code: '<p>a</p>' }, { language: 'python', code: 'print(1)' }, { language: '', code: 'plain' }
    ])
  })
  it('ignores a block that is never closed and understands ~~~ fences', () => {
    expect(fencedBlocks('```html\n<p>cut')).toEqual([])
    expect(fencedBlocks('~~~svg\n<svg/>\n~~~')).toEqual([{ language: 'svg', code: '<svg/>' }])
  })
  it('a longer fence can hold a shorter one', () => {
    expect(fencedBlocks('````md\n```js\nx\n```\n````')).toEqual([{ language: 'md', code: '```js\nx\n```' }])
  })
})

describe('previewKindOf', () => {
  it('html and svg can be shown; xml only when it starts with <svg; other languages never', () => {
    expect(previewKindOf('html', '<p/>')).toBe('html')
    expect(previewKindOf('HTML', '<p/>')).toBe('html')
    expect(previewKindOf('svg', '<svg/>')).toBe('svg')
    expect(previewKindOf('xml', '  <svg width="1"/>')).toBe('svg')
    expect(previewKindOf('xml', '<note/>')).toBeNull()
    expect(previewKindOf('python', 'print(1)')).toBeNull()
  })
})

describe('lastPreviewBlock', () => {
  it('finds the last html block that has at least 5 lines', () => {
    const md = `${fence('html', html5.replace('Hi', 'First'))}\ntext\n${fence('html', html5.replace('Hi', 'Last'))}\n${fence('html', '<p>short</p>')}`
    const found = lastPreviewBlock(md)
    expect(found?.kind).toBe('html')
    expect(found?.code).toContain('Last')
  })

  it('treats an xml block that starts with <svg as an svg', () => {
    const found = lastPreviewBlock(fence('xml', '<svg xmlns="http://www.w3.org/2000/svg">\n<circle r="1"/>\n<circle r="2"/>\n<circle r="3"/>\n</svg>'))
    expect(found?.kind).toBe('svg')
  })

  it('ignores python and other languages', () => {
    expect(lastPreviewBlock(fence('python', 'a\nb\nc\nd\ne\nf'))).toBeNull()
  })

  it('returns nothing for an html block of 3 lines', () => {
    expect(lastPreviewBlock(fence('html', '<div>\n<p>x</p>\n</div>'))).toBeNull()
  })

  it('the number of lines can be changed, and empty lines at the end do not count', () => {
    expect(lastPreviewBlock(fence('html', '<div>\n<p>x</p>\n</div>'), 3)?.kind).toBe('html')
    expect(lastPreviewBlock(fence('html', '<div>\n<p>x</p>\n</div>\n\n\n'), 4)).toBeNull()
  })
})

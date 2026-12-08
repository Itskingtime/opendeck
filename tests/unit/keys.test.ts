import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseCombo, sameCombo } from '../../src/main/control/keys'
import { KeyStore, type Cipher } from '../../src/main/storage/keys'

// Two kinds of keys: the keyboard's (the computer tool) and the API keys the app saves (Stage 10.4, at the end).

describe('parseCombo', () => {
  it('ctrl+shift+s: the modifiers in order and the letter', () => {
    expect(parseCombo('ctrl+shift+s')).toEqual({ modifiers: [0x11, 0x10], key: { vk: 0x53, extended: false } })
  })

  it('names are not case sensitive and spaces around the plus are fine', () => {
    expect(parseCombo('Ctrl + ALT + Esc')).toEqual({ modifiers: [0x11, 0x12], key: { vk: 0x1b, extended: false } })
    expect(parseCombo('Control+A')).toEqual({ modifiers: [0x11], key: { vk: 0x41, extended: false } })
  })

  it('Enter, Return, Tab, Space and Backspace', () => {
    expect(parseCombo('Enter').key.vk).toBe(0x0d)
    expect(parseCombo('return').key.vk).toBe(0x0d)
    expect(parseCombo('tab').key.vk).toBe(0x09)
    expect(parseCombo('space').key.vk).toBe(0x20)
    expect(parseCombo('backspace').key.vk).toBe(0x08)
  })

  it('the grey keys are extended: arrows, home, end, page keys, insert and delete', () => {
    for (const name of ['left', 'right', 'up', 'down', 'home', 'end', 'pageup', 'pagedown', 'insert', 'delete', 'del']) {
      expect(parseCombo(name).key.extended, name).toBe(true)
    }
    expect(parseCombo('left').key.vk).toBe(0x25)
    expect(parseCombo('enter').key.extended).toBe(false)
  })

  it('function keys f1 to f24', () => {
    expect(parseCombo('f1').key.vk).toBe(0x70)
    expect(parseCombo('f5').key.vk).toBe(0x74)
    expect(parseCombo('f12').key.vk).toBe(0x7b)
    expect(parseCombo('f24').key.vk).toBe(0x87)
    expect(() => parseCombo('f25')).toThrow('Unknown key "f25".')
  })

  it('letters, digits and punctuation', () => {
    expect(parseCombo('a').key.vk).toBe(0x41)
    expect(parseCombo('z').key.vk).toBe(0x5a)
    expect(parseCombo('0').key.vk).toBe(0x30)
    expect(parseCombo('9').key.vk).toBe(0x39)
    const marks: Record<string, number> = { '-': 0xbd, '=': 0xbb, '[': 0xdb, ']': 0xdd, ';': 0xba, "'": 0xde, ',': 0xbc, '.': 0xbe, '/': 0xbf, '\\': 0xdc, '`': 0xc0 }
    for (const [mark, vk] of Object.entries(marks)) expect(parseCombo(`ctrl+${mark}`).key.vk, mark).toBe(vk)
  })

  it('win, cmd and meta all mean the Windows key, alone or as a modifier', () => {
    expect(parseCombo('win+r')).toEqual({ modifiers: [0x5b], key: { vk: 0x52, extended: false } })
    expect(parseCombo('cmd+e').modifiers).toEqual([0x5b])
    expect(parseCombo('meta+d').modifiers).toEqual([0x5b])
    expect(parseCombo('win')).toEqual({ modifiers: [], key: { vk: 0x5b, extended: false } })
  })

  it('an unknown name is an error that says which one', () => {
    expect(() => parseCombo('foo')).toThrow('Unknown key "foo".')
    expect(() => parseCombo('ctrl+foo')).toThrow('Unknown key "foo".')
  })

  it('only modifiers can be held down in front of the key', () => {
    expect(() => parseCombo('a+b')).toThrow(/"a" cannot be held down/)
    expect(() => parseCombo('ctrl+')).toThrow(/is not a key/)
    expect(() => parseCombo('')).toThrow(/is not a key/)
  })

  it('Ctrl+Alt+Delete is refused, in any spelling and order', () => {
    for (const combo of ['ctrl+alt+delete', 'ctrl+alt+del', 'alt+ctrl+Delete', 'CTRL+ALT+DEL']) {
      expect(() => parseCombo(combo), combo).toThrow('Windows does not allow sending Ctrl+Alt+Delete.')
    }
    expect(parseCombo('ctrl+delete').key.vk).toBe(0x2e)                                  // only the full combination is refused
  })
})

describe('sameCombo', () => {
  it('ignores the order of the modifiers', () => {
    expect(sameCombo(parseCombo('ctrl+alt+esc'), parseCombo('Alt+Ctrl+Escape'))).toBe(true)
    expect(sameCombo(parseCombo('ctrl+alt+esc'), parseCombo('ctrl+esc'))).toBe(false)
    expect(sameCombo(parseCombo('ctrl+alt+f12'), parseCombo('ctrl+alt+esc'))).toBe(false)
  })
})

const API_KEY = 'sk-or-v1-made-up-key-for-unit-tests'

/** Stands in for safeStorage: "encrypts" by adding a marker, and only decrypts what has it. */
const cipher: Cipher = {
  available: () => true,
  encrypt: (plain) => Buffer.from(`sealed:${plain}`, 'utf8').toString('base64'),
  decrypt: (sealed) => {
    const text = Buffer.from(sealed, 'base64').toString('utf8')
    if (!text.startsWith('sealed:')) throw new Error('not sealed here')
    return text.slice('sealed:'.length)
  }
}
const newFile = (): string => join(mkdtempSync(join(tmpdir(), 'dsd-unit-keys-')), 'keys.json')

describe('KeyStore', () => {
  it('gives a saved key back and never writes it as plain text', async () => {
    const file = newFile()
    await new KeyStore(file, cipher).set('openrouter', API_KEY)
    expect(new KeyStore(file, cipher).load()).toEqual({ openrouter: API_KEY, deepseek: null, unreadable: [] })
    expect(readFileSync(file, 'utf8')).not.toContain(API_KEY)
  })

  it('remove drops that key and keeps the other one', async () => {
    const file = newFile()
    const store = new KeyStore(file, cipher)
    await store.set('openrouter', API_KEY)
    await store.set('deepseek', 'sk-made-up-second-key')
    await store.remove('openrouter')
    expect(new KeyStore(file, cipher).load()).toEqual({ openrouter: null, deepseek: 'sk-made-up-second-key', unreadable: [] })
  })

  it('lists a key that can no longer be decrypted', async () => {
    const file = newFile()
    await new KeyStore(file, cipher).set('openrouter', API_KEY)
    const other: Cipher = { ...cipher, decrypt: () => { throw new Error('another Windows user sealed this') } }
    expect(new KeyStore(file, other).load()).toEqual({ openrouter: null, deepseek: null, unreadable: ['openrouter'] })
  })

  it('treats a damaged file as empty', () => {
    const file = newFile()
    writeFileSync(file, '{ not json')
    expect(new KeyStore(file, cipher).load()).toEqual({ openrouter: null, deepseek: null, unreadable: [] })
  })

  it('refuses to save when the PC cannot encrypt', async () => {
    const store = new KeyStore(newFile(), { ...cipher, available: () => false })
    expect(store.canSave()).toBe(false)
    await expect(store.set('openrouter', API_KEY)).rejects.toThrow("This PC can't encrypt the key, so it was not saved.")
  })
})

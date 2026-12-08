// Key names to Windows virtual-key codes (PLAN §15.3). Pure: no electron, no native calls.
export interface KeySpec { vk: number; extended: boolean }
export interface Combo { modifiers: number[]; key: KeySpec }

const VK_CTRL = 0x11
const VK_SHIFT = 0x10
const VK_ALT = 0x12
const VK_WIN = 0x5b

const MODIFIERS: Record<string, number> = {
  ctrl: VK_CTRL, control: VK_CTRL, shift: VK_SHIFT, alt: VK_ALT, win: VK_WIN, cmd: VK_WIN, meta: VK_WIN
}

/** Keys that Windows marks as "extended" (the grey keys next to the main block). */
const KEYS: Record<string, KeySpec> = {
  enter: { vk: 0x0d, extended: false }, return: { vk: 0x0d, extended: false },
  esc: { vk: 0x1b, extended: false }, escape: { vk: 0x1b, extended: false },
  tab: { vk: 0x09, extended: false }, backspace: { vk: 0x08, extended: false },
  delete: { vk: 0x2e, extended: true }, del: { vk: 0x2e, extended: true }, insert: { vk: 0x2d, extended: true },
  home: { vk: 0x24, extended: true }, end: { vk: 0x23, extended: true },
  pageup: { vk: 0x21, extended: true }, pagedown: { vk: 0x22, extended: true },
  left: { vk: 0x25, extended: true }, up: { vk: 0x26, extended: true }, right: { vk: 0x27, extended: true }, down: { vk: 0x28, extended: true },
  space: { vk: 0x20, extended: false }, capslock: { vk: 0x14, extended: false }, printscreen: { vk: 0x2c, extended: false },
  '-': { vk: 0xbd, extended: false }, '=': { vk: 0xbb, extended: false }, '[': { vk: 0xdb, extended: false }, ']': { vk: 0xdd, extended: false },
  ';': { vk: 0xba, extended: false }, "'": { vk: 0xde, extended: false }, ',': { vk: 0xbc, extended: false }, '.': { vk: 0xbe, extended: false },
  '/': { vk: 0xbf, extended: false }, '\\': { vk: 0xdc, extended: false }, '`': { vk: 0xc0, extended: false }
}

function keyNamed(name: string): KeySpec | null {
  if (KEYS[name]) return KEYS[name]
  if (/^[a-z]$/.test(name)) return { vk: 0x41 + name.charCodeAt(0) - 97, extended: false }
  if (/^[0-9]$/.test(name)) return { vk: 0x30 + Number(name), extended: false }
  const f = /^f([1-9]|1\d|2[0-4])$/.exec(name)
  if (f) return { vk: 0x70 + Number(f[1]) - 1, extended: false }
  if (name in MODIFIERS) return { vk: MODIFIERS[name], extended: false }          // a modifier pressed on its own, like "win"
  return null
}

/**
 * "ctrl+shift+s" becomes `{ modifiers: [0x11, 0x10], key: { vk: 0x53, extended: false } }`. Names are not case sensitive.
 * Ctrl+Alt+Delete is refused: Windows does not let a program send it.
 */
export function parseCombo(combo: string): Combo {
  const parts = combo.split('+').map((p) => p.trim().toLowerCase())
  if (parts.length === 0 || parts.some((p) => p === '')) throw new Error(`"${combo}" is not a key or a key combination.`)
  const keyName = parts[parts.length - 1]
  const modifiers: number[] = []
  for (const name of parts.slice(0, -1)) {
    const vk = MODIFIERS[name]
    if (vk === undefined) throw new Error(`"${name}" cannot be held down as part of "${combo}". Use ctrl, shift, alt or win.`)
    modifiers.push(vk)
  }
  const key = keyNamed(keyName)
  if (!key) throw new Error(`Unknown key "${keyName}".`)
  if (key.vk === 0x2e && modifiers.includes(VK_CTRL) && modifiers.includes(VK_ALT)) throw new Error('Windows does not allow sending Ctrl+Alt+Delete.')
  return { modifiers, key }
}

/** The same combination, whatever the order of modifiers or the spelling (for comparing with the reserved ones). */
export function sameCombo(a: Combo, b: Combo): boolean {
  return a.key.vk === b.key.vk && a.modifiers.length === b.modifiers.length && [...a.modifiers].sort().join() === [...b.modifiers].sort().join()
}

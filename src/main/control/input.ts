import koffi from 'koffi'
import { parseCombo } from './keys'

// Mouse and keyboard through the Windows SendInput function (PLAN §15.3). No electron import: this runs under vitest too.
const MOUSEINPUT = koffi.struct('MOUSEINPUT', { dx: 'long', dy: 'long', mouseData: 'uint32_t', dwFlags: 'uint32_t', time: 'uint32_t', dwExtraInfo: 'uintptr_t' })
const KEYBDINPUT = koffi.struct('KEYBDINPUT', { wVk: 'uint16_t', wScan: 'uint16_t', dwFlags: 'uint32_t', time: 'uint32_t', dwExtraInfo: 'uintptr_t' })
const HARDWAREINPUT = koffi.struct('HARDWAREINPUT', { uMsg: 'uint32_t', wParamL: 'uint16_t', wParamH: 'uint16_t' })
const INPUT_UNION = koffi.union('INPUT_UNION', { mi: MOUSEINPUT, ki: KEYBDINPUT, hi: HARDWAREINPUT })
const INPUT = koffi.struct('INPUT', { type: 'uint32_t', u: INPUT_UNION })
/** Must be 40 on 64-bit Windows; SendInput refuses any other size (a unit test checks it). */
export const INPUT_SIZE: number = koffi.sizeof(INPUT)

interface Native {
  sendInput: (count: number, inputs: unknown, size: number) => number
  setCursorPos: (x: number, y: number) => boolean
}
let native: Native | null = null
/** user32.dll is opened when the first input is sent, so loading this file costs nothing. */
function user32(): Native {
  if (!native) {
    const lib = koffi.load('user32.dll')
    native = {
      sendInput: lib.func('uint32_t __stdcall SendInput(uint32_t cInputs, _In_ INPUT *pInputs, int cbSize)'),
      setCursorPos: lib.func('bool __stdcall SetCursorPos(int X, int Y)')
    }
  }
  return native
}

const M = { LEFTDOWN: 0x2, LEFTUP: 0x4, RIGHTDOWN: 0x8, RIGHTUP: 0x10, MIDDLEDOWN: 0x20, MIDDLEUP: 0x40, WHEEL: 0x800, HWHEEL: 0x1000 }
const K = { EXTENDED: 0x1, KEYUP: 0x2, UNICODE: 0x4 }
const WHEEL_DELTA = 120
const BUTTONS = {
  left: { down: M.LEFTDOWN, up: M.LEFTUP, id: 'mouse:left' },
  right: { down: M.RIGHTDOWN, up: M.RIGHTUP, id: 'mouse:right' },
  middle: { down: M.MIDDLEDOWN, up: M.MIDDLEUP, id: 'mouse:middle' }
} as const
export type MouseButton = keyof typeof BUTTONS

const pressed = new Set<string>()                                  // 'mouse:left', 'vk:17:0', ... so that releaseAll() can let go of them
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const stopped = (): DOMException => new DOMException('Stopped', 'AbortError')

function send(input: unknown): void {
  user32().sendInput(1, input, INPUT_SIZE)
}
function mouse(flags: number, data = 0): void {
  send({ type: 0, u: { mi: { dx: 0, dy: 0, mouseData: data >>> 0, dwFlags: flags, time: 0, dwExtraInfo: 0 } } })
}
function key(vk: number, up: boolean, extended: boolean): void {
  send({ type: 1, u: { ki: { wVk: vk, wScan: 0, dwFlags: (up ? K.KEYUP : 0) | (extended ? K.EXTENDED : 0), time: 0, dwExtraInfo: 0 } } })
}
function unicode(code: number, up: boolean): void {
  send({ type: 1, u: { ki: { wVk: 0, wScan: code, dwFlags: K.UNICODE | (up ? K.KEYUP : 0), time: 0, dwExtraInfo: 0 } } })
}
const keyId = (vk: number, extended: boolean): string => `vk:${vk}:${extended ? 1 : 0}`

export const input = {
  moveTo(x: number, y: number): void {
    user32().setCursorPos(x, y)
  },

  /** One click or two (a double click: the second press follows after 60 ms). */
  async click(button: MouseButton, count = 1): Promise<void> {
    const b = BUTTONS[button]
    for (let i = 0; i < count; i++) {
      if (i > 0) await sleep(60)
      pressed.add(b.id)
      mouse(b.down)
      mouse(b.up)
      pressed.delete(b.id)
    }
  },

  /** Press at `from`, move to `to` in 12 small steps (a drag needs movement in between), let go. */
  async drag(from: { x: number; y: number }, to: { x: number; y: number }, signal: AbortSignal): Promise<void> {
    input.moveTo(from.x, from.y)
    await sleep(30)
    mouse(M.LEFTDOWN)
    pressed.add('mouse:left')
    try {
      for (let step = 1; step <= 12; step++) {
        if (signal.aborted) throw stopped()
        input.moveTo(Math.round(from.x + ((to.x - from.x) * step) / 12), Math.round(from.y + ((to.y - from.y) * step) / 12))
        await sleep(15)
      }
    } finally {
      mouse(M.LEFTUP)
      pressed.delete('mouse:left')
    }
  },

  scroll(direction: 'up' | 'down' | 'left' | 'right', amount: number): void {
    const clicks = Math.max(1, Math.round(amount))
    if (direction === 'up') mouse(M.WHEEL, WHEEL_DELTA * clicks)
    else if (direction === 'down') mouse(M.WHEEL, -WHEEL_DELTA * clicks)
    else if (direction === 'right') mouse(M.HWHEEL, WHEEL_DELTA * clicks)
    else mouse(M.HWHEEL, -WHEEL_DELTA * clicks)
  },

  /** Types text character by character as Unicode, so any layout and any language works. A new line is Enter, a tab is Tab. */
  async typeText(text: string, signal: AbortSignal): Promise<void> {
    for (let i = 0; i < text.length; i++) {
      if (signal.aborted) throw stopped()
      const ch = text[i]
      if (ch === '\n') {
        key(0x0d, false, false)
        key(0x0d, true, false)
      } else if (ch === '\t') {
        key(0x09, false, false)
        key(0x09, true, false)
      } else if (ch !== '\r') {
        const code = text.charCodeAt(i)                             // the halves of a character outside the BMP are sent one by one
        unicode(code, false)
        unicode(code, true)
      }
      await sleep(8)
    }
  },

  /** "ctrl+shift+s": modifiers down in order, the key, then everything up again in reverse. A bad combination throws before anything is sent. */
  pressCombo(combo: string): void {
    const { modifiers, key: main } = parseCombo(combo)
    try {
      for (const vk of modifiers) {
        key(vk, false, false)
        pressed.add(keyId(vk, false))
      }
      pressed.add(keyId(main.vk, main.extended))
      key(main.vk, false, main.extended)
      key(main.vk, true, main.extended)
      pressed.delete(keyId(main.vk, main.extended))
    } finally {
      for (const vk of [...modifiers].reverse()) {
        key(vk, true, false)
        pressed.delete(keyId(vk, false))
      }
    }
  },

  /** Lets go of every mouse button and key this module still holds down (after a Stop or an error). */
  releaseAll(): void {
    for (const id of [...pressed]) {
      if (id === BUTTONS.left.id) mouse(M.LEFTUP)
      else if (id === BUTTONS.right.id) mouse(M.RIGHTUP)
      else if (id === BUTTONS.middle.id) mouse(M.MIDDLEUP)
      else {
        const [, vk, extended] = id.split(':')
        key(Number(vk), true, extended === '1')
      }
      pressed.delete(id)
    }
  },

  /** For tests: what is held down right now. */
  heldDown(): string[] {
    return [...pressed]
  }
}

import { describe, expect, it } from 'vitest'
import { INPUT_SIZE, input } from '../../src/main/control/input'

describe('SendInput structures', () => {
  it('an INPUT is 40 bytes on 64-bit Windows (SendInput refuses any other size)', () => {
    expect(INPUT_SIZE).toBe(40)
  })

  it('a combination that Windows does not allow throws before anything is sent', () => {
    expect(() => input.pressCombo('ctrl+alt+delete')).toThrow('Windows does not allow sending Ctrl+Alt+Delete.')
    expect(() => input.pressCombo('nonsense')).toThrow('Unknown key "nonsense".')
    expect(input.heldDown()).toEqual([])
  })

  it('typing stops at once when the signal is already aborted, and nothing stays pressed', async () => {
    const stop = new AbortController()
    stop.abort()
    await expect(input.typeText('hello', stop.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(input.heldDown()).toEqual([])
  })
})

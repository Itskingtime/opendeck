import { spawn } from 'node:child_process'
import { appendFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ControlLogEntry } from '@shared/types'
import { captureDisplay, displayGeometry } from '../control/capture'
import { input } from '../control/input'
import { parseCombo, sameCombo } from '../control/keys'
import { toPhysical } from '../control/mapping'
import { ingestImage } from '../images/process'
import { dataPath, toRel } from '../paths'
import { toolErr, type ToolContext, type ToolResult } from './schemas'

type Action = 'screenshot' | 'move' | 'click' | 'double_click' | 'right_click' | 'middle_click' | 'drag' | 'type' | 'key' | 'scroll' | 'open_app' | 'wait'
export interface ComputerArgs {
  action: Action
  x?: number; y?: number; to_x?: number; to_y?: number
  text?: string
  direction?: 'up' | 'down' | 'left' | 'right'
  amount?: number
  seconds?: number
}

const MAX_TYPED = 2000
const OPEN_APP_WAIT_MS = 1500
/** These stop computer control, so the AI may not press them itself (PLAN §15.3). */
const RESERVED = ['ctrl+alt+esc', 'ctrl+alt+f12'].map(parseCombo)
const stepCounters = new Map<string, number>()

/** The AI got its arguments wrong; the message goes back to it. */
class BadArgs extends Error {}

const isAbort = (e: unknown): boolean => (e as { name?: string } | null)?.name === 'AbortError'
const stopped = (): DOMException => new DOMException('Stopped', 'AbortError')

/** A pause that ends early, with an AbortError, when the run is stopped. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(stopped())
    const timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve() }, ms)
    const onAbort = (): void => { clearTimeout(timer); reject(stopped()) }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/** Does what the AI asked for. Returns how long to wait afterwards besides the usual pause. */
async function perform(a: ComputerArgs, ctx: ToolContext, at: { x: number; y: number } | null, to: { x: number; y: number } | null): Promise<number> {
  const need = (ok: boolean, what: string): void => {
    if (!ok) throw new BadArgs(`${a.action} needs ${what}.`)
  }
  switch (a.action) {
    case 'screenshot':
      return 0
    case 'move':
      need(at !== null, 'x and y')
      input.moveTo(at!.x, at!.y)
      return 0
    case 'click':
    case 'double_click':
    case 'right_click':
    case 'middle_click':
      if (at) input.moveTo(at.x, at.y)
      await input.click(a.action === 'right_click' ? 'right' : a.action === 'middle_click' ? 'middle' : 'left', a.action === 'double_click' ? 2 : 1)
      return 0
    case 'drag':
      need(at !== null && to !== null, 'x, y, to_x and to_y')
      await input.drag(at!, to!, ctx.signal)
      return 0
    case 'type':
      need(typeof a.text === 'string' && a.text.length > 0, 'text')
      if (a.text!.length > MAX_TYPED) throw new BadArgs(`type: text is longer than ${MAX_TYPED} characters. Type it in parts.`)
      await input.typeText(a.text!, ctx.signal)
      return 0
    case 'key': {
      need(typeof a.text === 'string' && a.text.trim() !== '', 'text (the key, like ctrl+s)')
      let combo
      try {
        combo = parseCombo(a.text!)
      } catch (e) {
        throw new BadArgs(e instanceof Error ? e.message : String(e))
      }
      if (RESERVED.some((r) => sameCombo(r, combo))) throw new BadArgs('That key combo is reserved for stopping computer control.')
      input.pressCombo(a.text!)
      return 0
    }
    case 'scroll':
      if (at) input.moveTo(at.x, at.y)
      input.scroll(a.direction ?? 'down', a.amount ?? 3)
      return 0
    case 'open_app':
      need(typeof a.text === 'string' && a.text.trim() !== '', 'text (the app name, a path or an address)')
      if (a.text!.includes('"')) throw new BadArgs('open_app: the name cannot contain a double quote.')
      spawn(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', `"start "" "${a.text}""`], { windowsVerbatimArguments: true, detached: true, windowsHide: true, stdio: 'ignore' }).unref()
      return OPEN_APP_WAIT_MS
    case 'wait':
      return Math.min(a.seconds ?? 1, 10) * 1000
    default:
      throw new BadArgs(`Unknown action "${String((a as { action: unknown }).action)}".`)
  }
}

/**
 * The computer tool (PLAN §15.4): does one mouse or keyboard action on the chosen screen, then answers with a new screenshot so the
 * AI can check the result. Every action is written to `data/control/<run>/log.jsonl` with its screenshot.
 */
export async function computerTool(a: ComputerArgs, ctx: ToolContext): Promise<ToolResult> {
  if (ctx.mode !== 'control') return toolErr('BAD_ARGS', 'computer is only available in Take control mode.')
  const { control: settings } = ctx.settings
  const { display, geometry: g } = displayGeometry(settings.displayId, settings.screenshotLongSide)
  const step = (stepCounters.get(ctx.runId) ?? 0) + 1
  stepCounters.set(ctx.runId, step)
  const dir = dataPath('control', ctx.runId)
  const entry: ControlLogEntry = { ts: new Date().toISOString(), step, action: a.action, args: JSON.stringify(a), physical: null, screenshot: '', ok: true, error: null }
  const log = async (): Promise<void> => {
    await mkdir(dir, { recursive: true })
    await appendFile(join(dir, 'log.jsonl'), `${JSON.stringify(entry)}\n`, 'utf8')
  }

  try {
    if ((a.x === undefined) !== (a.y === undefined)) throw new BadArgs(`${a.action} needs both x and y.`)
    const at = a.x !== undefined && a.y !== undefined ? toPhysical(a.x, a.y, g, settings.coordMode) : null
    const to = a.to_x !== undefined && a.to_y !== undefined ? toPhysical(a.to_x, a.to_y, g, settings.coordMode) : null
    entry.physical = at
    ctx.control?.reportStep(step, `Step ${step}: ${a.action}${a.x !== undefined ? ` (${a.x}, ${a.y})` : ''}`)

    const extraWait = await perform(a, ctx, at, to)
    await pause(extraWait + settings.actionDelayMs, ctx.signal)

    const shot = await captureDisplay(display.id, settings.screenshotLongSide)
    await mkdir(dir, { recursive: true })
    const file = join(dir, `step-${step}.jpg`)
    await writeFile(file, shot.jpeg)
    entry.screenshot = toRel(file)
    // The picture the AI sees must be the size its coordinates refer to, so the image limit may not shrink it.
    const images = { ...ctx.settings.images, maxLongSide: Math.max(ctx.settings.images.maxLongSide, settings.screenshotLongSide) }
    const ref = await ingestImage(ctx.chatId, 'screenshot.jpg', shot.jpeg, images)
    await log()

    const where = at ? ` at (${a.x}, ${a.y}) → screen (${at.x}, ${at.y})` : ''
    const toWhere = to ? ` to (${a.to_x}, ${a.to_y}) → screen (${to.x}, ${to.y})` : ''
    return { content: `Did ${a.action}${where}${toWhere}. Screenshot ${shot.geometry.imgW}x${shot.geometry.imgH} attached.`, images: [ref], isError: false }
  } catch (e) {
    input.releaseAll()                                                      // never leave a button or key held down
    if (isAbort(e)) {
      entry.ok = false
      entry.error = 'Stopped'
      await log().catch(() => {})
      throw e
    }
    entry.ok = false
    entry.error = e instanceof Error ? e.message.split('\n')[0] : String(e)
    await log().catch(() => {})
    if (e instanceof BadArgs) return toolErr('BAD_ARGS', e.message)
    const message = entry.error.replace(/^NO_DISPLAY:\s*/, '')
    return toolErr(entry.error.startsWith('NO_DISPLAY') ? 'NO_DISPLAY' : 'FAILED', message)
  }
}

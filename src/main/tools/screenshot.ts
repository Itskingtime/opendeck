import { captureDisplay, listDisplays } from '../control/capture'
import { ingestImage } from '../images/process'
import { getMainWindow } from '../window'
import { toolErr, type ToolContext, type ToolResult } from './schemas'

const HIDE_MS = 250

/**
 * A picture of one display with the app window out of the way: the window is hidden for the moment of the capture and comes back
 * afterwards, also when the capture fails. A window that is already minimized (Take control) is left alone.
 */
export async function captureHidingWindow(displayId: number | null, longSide: number): Promise<Awaited<ReturnType<typeof captureDisplay>>> {
  const win = getMainWindow()
  const hide = !!win && win.isVisible() && !win.isMinimized()
  if (win && hide) {
    win.hide()
    await new Promise((resolve) => setTimeout(resolve, HIDE_MS))
  }
  try {
    return await captureDisplay(displayId, longSide)
  } finally {
    if (win && hide) win.show()
  }
}

/** take_screenshot (PLAN §11.2): one picture of a display, saved as an image of the chat. Only offered to models that can read images. */
export async function takeScreenshot(args: { display_id?: number }, ctx: ToolContext): Promise<ToolResult> {
  if (!ctx.vision) return toolErr('NO_VISION', 'The current model cannot read images, so a screenshot would be of no use.')
  const displays = listDisplays()
  if (args.display_id !== undefined && !displays.some((d) => d.id === args.display_id)) {
    return toolErr('BAD_ARGS', `There is no display with id ${args.display_id}. Known ids: ${displays.map((d) => d.id).join(', ')}.`)
  }
  try {
    const shot = await captureHidingWindow(args.display_id ?? ctx.settings.control.displayId, ctx.settings.control.screenshotLongSide)
    const ref = await ingestImage(ctx.chatId, 'screenshot.jpg', shot.jpeg, ctx.settings.images)
    const label = displays.find((d) => d.id === shot.display.id)?.label ?? 'the screen'
    return { content: `Screenshot of ${label}, sent as ${ref.width}x${ref.height}.`, images: [ref], isError: false }
  } catch (e) {
    return toolErr('NO_DISPLAY', (e instanceof Error ? e.message : String(e)).replace(/^NO_DISPLAY:\s*/, ''))
  }
}

import { Terminal } from '@xterm/headless'

/**
 * A terminal with no window: it takes the raw output of a command (colors, cursor moves, redraws) and gives back the plain
 * text a person would see on the screen. This is what the AI reads (PLAN §14.4).
 */
export class HeadlessCapture {
  private term: Terminal

  constructor(cols: number, rows: number) {
    this.term = new Terminal({ cols, rows, scrollback: 10000, allowProposedApi: true })
  }

  write(data: string): void {
    this.term.write(data)
  }

  resize(cols: number, rows: number): void {
    this.term.resize(cols, rows)
  }

  dispose(): void {
    this.term.dispose()
  }

  /** The last `lastLines` lines of the screen and its scroll-back, without trailing empty lines. */
  async text(lastLines: number): Promise<string> {
    await new Promise<void>((resolve) => this.term.write('', resolve))        // let pending writes finish first
    const buf = this.term.buffer.active
    const lines: string[] = []
    for (let i = 0; i < buf.length; i++) {
      const line = buf.getLine(i)
      if (!line) continue
      const s = line.translateToString(true)
      if (line.isWrapped && lines.length) lines[lines.length - 1] += s
      else lines.push(s)
    }
    while (lines.length && lines[lines.length - 1].trim() === '') lines.pop()
    return lines.slice(-lastLines).join('\n')
  }
}

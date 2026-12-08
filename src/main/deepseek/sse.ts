export class SseParser {
  private buf = ''
  private dataLines: string[] = []
  constructor(private onData: (data: string) => void) {}
  push(chunk: string): void {
    this.buf += chunk
    let nl: number
    while ((nl = this.buf.indexOf('\n')) !== -1) {
      let line = this.buf.slice(0, nl)
      this.buf = this.buf.slice(nl + 1)
      if (line.endsWith('\r')) line = line.slice(0, -1)
      this.handleLine(line)
    }
  }
  end(): void {
    if (this.buf.length) { this.handleLine(this.buf.replace(/\r$/, '')); this.buf = '' }
    this.handleLine('')
  }
  private handleLine(line: string): void {
    if (line === '') {                                   // blank line ends one event
      if (this.dataLines.length) { const d = this.dataLines.join('\n'); this.dataLines = []; this.onData(d) }
      return
    }
    if (line.startsWith(':')) return                     // comment, e.g. ": keep-alive"
    if (line.startsWith('data:')) this.dataLines.push(line.slice(5).replace(/^ /, ''))
    // ignore "event:", "id:", "retry:"
  }
}

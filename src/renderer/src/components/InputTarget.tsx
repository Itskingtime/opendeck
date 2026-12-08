import { useEffect, useRef } from 'react'

interface TargetState {
  value: string
  clicks: number
  dblclicks: number
  rightClicks: number
  wheel: number
  /** Where the mouse went down inside the drag area, and how far it moved before it came up (CSS pixels). */
  drag: { x: number; y: number; width: number; height: number } | null
}

declare global {
  interface Window {
    __dsdState?: TargetState
  }
}

const box = { position: 'absolute', boxSizing: 'border-box' } as const

/**
 * A test page (route #input-target, debug only): fixed controls in fixed places that count what the computer tool does to them.
 * It is read back through `window.__dsdState`.
 */
export function InputTarget() {
  const state = useRef<TargetState>({ value: '', clicks: 0, dblclicks: 0, rightClicks: 0, wheel: 0, drag: null })
  const dragArea = useRef<HTMLDivElement>(null)
  const down = useRef<{ x: number; y: number } | null>(null)

  useEffect(() => {
    window.__dsdState = state.current
    const relative = (e: MouseEvent): { x: number; y: number } => {
      const r = dragArea.current!.getBoundingClientRect()
      return { x: Math.round(e.clientX - r.left), y: Math.round(e.clientY - r.top) }
    }
    const onUp = (e: MouseEvent): void => {
      if (!down.current) return
      const up = relative(e)
      state.current.drag = { x: down.current.x, y: down.current.y, width: up.x - down.current.x, height: up.y - down.current.y }
      down.current = null
    }
    const onDown = (e: MouseEvent): void => {
      if (dragArea.current?.contains(e.target as Node)) down.current = relative(e)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('mouseup', onUp)
    }
  }, [])

  return (
    <div style={{ position: 'relative', width: 700, height: 500, background: '#ffffff', color: '#000000', overflow: 'hidden', fontFamily: 'sans-serif' }}>
      <textarea
        aria-label="Text box"
        style={{ ...box, left: 20, top: 20, width: 300, height: 120, border: '1px solid #888', padding: 4, color: '#000', background: '#fff' }}
        onChange={(e) => { state.current.value = e.target.value }}
      />
      <button
        type="button"
        style={{ ...box, left: 20, top: 160, width: 150, height: 40, color: '#000', background: '#e8e8e8', border: '1px solid #888' }}
        onClick={() => { state.current.clicks += 1 }}
        onDoubleClick={() => { state.current.dblclicks += 1 }}
        onContextMenu={(e) => { e.preventDefault(); state.current.rightClicks += 1 }}
      >
        Click me
      </button>
      <div
        data-testid="scroll-box"
        style={{ ...box, left: 20, top: 220, width: 300, height: 100, overflow: 'auto', border: '1px solid #888' }}
        onWheel={(e) => { state.current.wheel += e.deltaY }}
      >
        <div style={{ height: 1000, background: 'linear-gradient(#fff, #9cf)' }}>Scroll here</div>
      </div>
      <div ref={dragArea} style={{ ...box, left: 360, top: 20, width: 300, height: 300, border: '1px solid #888', background: '#eef' }}>Drag here</div>
    </div>
  )
}

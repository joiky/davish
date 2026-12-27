import type { Terminal } from '@xterm/xterm'

// xterm 6 rewrites the same rule for every grid size. In WebKit replacing
// that stylesheet invalidates styles across the desktop, even when the CSS
// is identical. Guard only this renderer's style node, never the prototype.
export function keepGridStyle(style: HTMLStyleElement | undefined) {
  if (
    !style ||
    !(style instanceof HTMLStyleElement) ||
    !Object.isExtensible(style) ||
    Object.hasOwn(style, 'textContent')
  )
    return
  const native = Object.getOwnPropertyDescriptor(Node.prototype, 'textContent')
  if (!native?.get || !native.set) return
  const write = native.set
  Object.defineProperty(style, 'textContent', {
    configurable: true,
    get: native.get,
    set(value: string | null) {
      if (value !== style.textContent) write.call(style, value)
    },
  })
}

// Each fit can reflow the scrollback, recreate every visible row and send
// SIGWINCH to a remote program. During a divider drag, use the browser's
// pre-paint size notification. Keep other layout changes debounced.
export function observeTerminalSize(
  host: HTMLElement,
  fit: () => void,
  live: () => boolean = () => false,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const observer = new ResizeObserver(([entry]) => {
    clearTimeout(timer)
    if (entry && entry.contentRect.width > 0 && entry.contentRect.height > 0) {
      if (live()) fit()
      else timer = setTimeout(fit, 96)
    }
  })
  observer.observe(host)
  return () => {
    observer.disconnect()
    clearTimeout(timer)
  }
}

// At most one resize in flight per session. A slow round trip should not
// replay intermediate sizes or let an older resize win the race.
export function ptyResizer(send: (cols: number, rows: number) => Promise<void>) {
  let busy = false
  let next: [number, number] | undefined
  function done() {
    busy = false
    if (next) {
      const size = next
      next = undefined
      resize(...size)
    }
  }
  function resize(cols: number, rows: number) {
    if (busy) {
      next = [cols, rows]
      return
    }
    busy = true
    void send(cols, rows).then(done, done)
  }
  return resize
}

// xterm 6 reflows the cursor line vertically but retains the old column.
// For a cursor following output, keep it at the new end (in cells, not
// string length) so the next write cannot overwrite the reflowed text.
export function fitText(term: Terminal | undefined, fit: { fit(): void } | undefined) {
  if (!term || !fit) return
  type Grid = {
    x: number
    y: number
    ybase: number
    lines: { get(index: number): { isWrapped: boolean; getTrimmedLength(): number } | undefined }
  }
  const grid = (term as unknown as { _core?: { buffer?: Grid } })._core?.buffer
  const end = () => grid?.lines?.get(grid.ybase + grid.y)?.getTrimmedLength?.()
  const cols = term.cols
  const atEnd =
    term.buffer.active.type === 'normal' &&
    grid &&
    grid.x === end() &&
    !grid.lines.get(grid.ybase + grid.y + 1)?.isWrapped
  fit.fit()
  if (atEnd && grid && term.cols !== cols) {
    const column = end()
    if (column !== undefined && column <= term.cols) grid.x = column
  }
}

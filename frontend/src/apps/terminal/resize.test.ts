import { Terminal } from '@xterm/xterm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fitText, keepGridStyle, observeTerminalSize, ptyResizer } from './resize'

describe('xterm grid stylesheet', () => {
  class Style {
    writes = 0
    css = 'span { height: 100% }'
    get textContent() {
      return this.css
    }
    set textContent(value: string) {
      this.css = value
      this.writes++
    }
  }
  const element = () => new Style() as Style & HTMLStyleElement
  beforeEach(() => {
    vi.stubGlobal('Node', Style)
    vi.stubGlobal('HTMLStyleElement', Style)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('skips identical CSS on resize only on the terminal grid, forwarding changed rules', () => {
    const style = element()
    const other = element()
    keepGridStyle(style)
    keepGridStyle(style)
    for (let i = 0; i < 100; i++) style.textContent = 'span { height: 100% }'
    expect(style.writes).toBe(0)
    other.textContent = style.textContent
    expect(other.writes).toBe(1)
    style.textContent = 'span { height: 90% }'
    expect(style.textContent).toBe('span { height: 90% }')
    expect(style.writes).toBe(1)
  })

  it('leaves other renderers, non-extensible nodes and custom setters alone', () => {
    keepGridStyle(undefined)
    const style = element()
    Object.preventExtensions(style)
    keepGridStyle(style)
    expect(Object.hasOwn(style, 'textContent')).toBe(false)
    const other = element()
    const set = vi.fn()
    Object.defineProperty(other, 'textContent', { set })
    keepGridStyle(other)
    other.textContent = 'grid'
    expect(set).toHaveBeenCalledWith('grid')
  })
})

describe('terminal layout', () => {
  let resize: (width: number, height: number) => void
  const disconnect = vi.fn()

  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(
          notify: (entries: { contentRect: { width: number; height: number } }[]) => void,
        ) {
          resize = (width, height) => notify([{ contentRect: { width, height } }])
        }
        observe() {}
        disconnect = disconnect
      },
    )
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('fits each visible divider drag frame and drops a stale pending fit', () => {
    let live = false
    const fit = vi.fn()
    const stop = observeTerminalSize({} as HTMLElement, fit, () => live)
    resize(700, 400)
    live = true
    resize(680, 400)
    resize(660, 400)
    expect(fit).toHaveBeenCalledTimes(2)
    resize(0, 0)
    live = false
    vi.runAllTimers()
    expect(fit).toHaveBeenCalledTimes(2)
    stop()
  })

  it('fits only the final size, even through a long stream of changes', () => {
    const fit = vi.fn()
    const stop = observeTerminalSize({} as HTMLElement, fit)
    for (let i = 0; i < 120; i++) {
      resize(700 + i, 500)
      vi.advanceTimersByTime(16)
    }
    expect(fit).not.toHaveBeenCalled()
    vi.advanceTimersByTime(120)
    expect(fit).toHaveBeenCalledTimes(1)
    resize(810, 510)
    vi.advanceTimersByTime(120)
    expect(fit).toHaveBeenCalledTimes(2)
    stop()
  })

  it('cancels a pending fit when hidden or detached and recovers on show', () => {
    const fit = vi.fn()
    const stop = observeTerminalSize({} as HTMLElement, fit)
    resize(700, 400)
    resize(0, 0)
    vi.runAllTimers()
    expect(fit).not.toHaveBeenCalled()
    resize(730, 400)
    vi.runAllTimers()
    expect(fit).toHaveBeenCalledTimes(1)
    resize(720, 400)
    stop()
    vi.runAllTimers()
    expect(disconnect).toHaveBeenCalled()
    expect(fit).toHaveBeenCalledTimes(1)
  })
})

describe('PTY resize', () => {
  it('sends only the latest pending size over a slow bridge, in order', async () => {
    let release!: () => void
    const wait = new Promise<void>((resolve) => (release = resolve))
    const send = vi.fn(() => wait)
    const resize = ptyResizer(send)
    resize(81, 24)
    resize(82, 26)
    resize(83, 28)
    expect(send.mock.calls).toEqual([[81, 24]])
    release()
    await wait
    expect(send.mock.calls).toEqual([
      [81, 24],
      [83, 28],
    ])
  })

  it('continues after a rejected resize', async () => {
    const send = vi.fn().mockRejectedValueOnce(new Error('closed')).mockResolvedValue(undefined)
    const resize = ptyResizer(send)
    resize(81, 24)
    resize(91, 25)
    await Promise.resolve()
    expect(send.mock.calls).toEqual([
      [81, 24],
      [91, 25],
    ])
  })
})

it('reflows live text on sidebar toggles and appends after the last wide cell', async () => {
  const term = new Terminal({ cols: 16, rows: 6, reflowCursorLine: true })
  const write = (text: string) => new Promise<void>((resolve) => term.write(text, resolve))
  const fit = (cols: number) => fitText(term, { fit: () => term.resize(cols, 6) })
  const line = (n: number) => term.buffer.active.getLine(n)?.translateToString(true)
  try {
    await write('first\r\n12345678终端')
    fit(8)
    expect(line(1)).toBe('12345678')
    expect(line(2)).toBe('终端')
    await write('!')
    fit(16)
    expect(line(0)).toBe('first')
    expect(line(1)).toBe('12345678终端!')
    expect(term.buffer.active.cursorX).toBe(13)
    await write('OK')
    expect(line(1)).toBe('12345678终端!OK')
  } finally {
    term.dispose()
  }
})

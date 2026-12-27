import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { type Edge, resizeRect } from './geometry'
import { RESIZE_OVERSCAN, resizePreview, type ResizePreview } from './resizePreview'

const start = { x: 200, y: 150, w: 640, h: 440 }

describe('live resize preview', () => {
  const paint = vi.fn<(value: ResizePreview | null) => void>()
  let frames: Map<number, FrameRequestCallback>
  function nextFrame(ms = 16) {
    vi.advanceTimersByTime(ms)
    const callbacks = [...frames.values()]
    frames.clear()
    for (const callback of callbacks) callback(performance.now())
  }
  beforeEach(() => {
    vi.useFakeTimers()
    paint.mockClear()
    frames = new Map()
    let id = 0
    vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => {
      frames.set(++id, fn)
      return id
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it.each<Edge>(['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se'])(
    'keeps the %s edge under the pointer and text at its original scale',
    (edge) => {
      const preview = resizePreview(start, paint)
      const target = resizeRect(start, edge, 35, -25)
      preview.move(target)
      const layer = paint.mock.calls[0]![0]!
      const [sx, sy] = layer.scale.split(' ').map(Number)
      const [ix, iy] = layer.inverse.split(' ').map(Number)
      expect(layer.w * sx!).toBeCloseTo(target.w)
      expect(layer.h * sy!).toBeCloseTo(target.h)
      expect(ix! * sx!).toBeCloseTo(1)
      expect(iy! * sy!).toBeCloseTo(1)
      expect(layer.w).toBe(start.w)
      expect(layer.h).toBe(start.h)
      expect(layer.w + (layer.dx ?? 0)).toBe(target.w)
      expect(layer.h + layer.dy).toBe(target.h)
      preview.stop()
    },
  )

  it('keeps a single layout across many frames and fits on a pause before release', () => {
    const preview = resizePreview(start, paint)
    for (let i = 1; i <= 60; i++) {
      preview.move({ ...start, w: start.w + i, h: start.h + i })
      nextFrame()
    }
    expect(paint.mock.calls.every(([layer]) => layer?.w === start.w)).toBe(true)
    expect(frames.size).toBe(1)
    nextFrame(90)
    nextFrame()
    expect(paint).toHaveBeenLastCalledWith(null)
    preview.move({ ...start, w: 708, h: 492 })
    expect(paint.mock.calls.at(-1)![0]).toMatchObject({ w: 700, h: 500 })
    preview.stop()
  })

  it('refreshes the base on a large jump without stretching a tiny window', () => {
    const preview = resizePreview(start, paint)
    preview.move({ ...start, w: 1080, h: 790 })
    expect(paint.mock.calls.at(-1)![0]).toMatchObject({ w: 1080, h: 790, dx: 0, dy: 0 })
    preview.move({ ...start, w: 1088, h: 795 })
    expect(paint.mock.calls.at(-1)![0]).toMatchObject({ w: 1080, h: 790 })
    preview.move({ ...start, w: 320, h: 200 })
    expect(paint.mock.calls.at(-1)![0]).toMatchObject({ w: 320, h: 200, scale: '1 1' })
    preview.stop()
  })

  it('slides columns to either edge without refitting on every direction change', () => {
    const preview = resizePreview(start, paint)
    for (const dx of [120, -120, RESIZE_OVERSCAN - 1, 42]) {
      preview.move({ ...start, w: start.w + dx })
      expect(paint.mock.calls.at(-1)![0]).toMatchObject({ w: start.w, dx, dy: 0 })
    }
    const w = start.w + RESIZE_OVERSCAN
    preview.move({ ...start, w, h: start.h + 12 })
    expect(paint.mock.calls.at(-1)![0]).toMatchObject({ w, h: start.h, dx: 0, dy: 12 })
    preview.move({ ...start, w: w + 15, h: start.h + 19 })
    expect(paint.mock.calls.at(-1)![0]).toMatchObject({ w, dx: 15, dy: 19 })
    preview.stop()
  })

  it('does not mistake a single blocked frame for a pause', () => {
    const preview = resizePreview(start, paint)
    for (let i = 1; i <= 10; i++) {
      preview.move({ ...start, w: start.w + i })
      nextFrame(150)
      expect(paint.mock.calls.at(-1)![0]?.w).toBe(start.w)
    }
    preview.stop()
    expect(frames.size).toBe(0)
  })

  it('skips the column layer until width changes and reuses it through a reversal', () => {
    const preview = resizePreview(start, paint)
    const taller = { ...start, h: 500 }
    preview.move(taller)
    expect(paint.mock.calls.at(-1)![0]).toMatchObject({ dx: undefined, dy: 60 })
    preview.move({ ...taller, w: start.w - 35 })
    preview.move(taller)
    expect(paint.mock.calls.at(-1)![0]).toMatchObject({ dx: 0, dy: 60 })
    nextFrame(100)
    nextFrame()
    preview.move(start)
    expect(paint.mock.calls.at(-1)![0]).toMatchObject({ dx: undefined, dy: -60 })
    preview.stop()
  })

  it('keeps the footer within the extra rows even on a tall screen', () => {
    const tall = { ...start, h: 1520 }
    const preview = resizePreview(tall, paint)
    preview.move({ ...tall, h: tall.h + RESIZE_OVERSCAN - 1 })
    expect(paint.mock.calls.at(-1)![0]?.dy).toBe(RESIZE_OVERSCAN - 1)
    const h = tall.h + RESIZE_OVERSCAN
    preview.move({ ...tall, h, w: tall.w + 24 })
    expect(paint.mock.calls.at(-1)![0]).toMatchObject({ h, w: tall.w, dx: 24, dy: 0 })
    preview.stop()
  })

  it('clears the preview immediately when the pointer returns to its start', () => {
    const preview = resizePreview(start, paint)
    preview.move({ ...start, h: 406 })
    preview.move(start)
    expect(paint).toHaveBeenLastCalledWith(null)
    expect(frames.size).toBe(0)
  })

  it('cancels the pending fit on release, cancellation or teardown', () => {
    const preview = resizePreview(start, paint)
    preview.move({ ...start, w: 674 })
    preview.stop()
    expect(paint).toHaveBeenLastCalledWith(null)
    expect(frames.size).toBe(0)
    nextFrame(150)
    nextFrame(150)
    expect(paint).toHaveBeenCalledTimes(2)
  })
})

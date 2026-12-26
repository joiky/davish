import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pointerFrame, trackPointer } from './trackPointer'

function start(slop = 3, isTrusted = true) {
  const el = Object.assign(new EventTarget(), {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => isTrusted,
    releasePointerCapture: vi.fn(),
  })
  const event = (type: string, x = 0, y = 0, pointerId = 7) =>
    Object.assign(new Event(type), { clientX: x, clientY: y, pointerId })
  const moves: number[][] = []
  const done = vi.fn()
  const cancel = trackPointer(
    {
      clientX: 100,
      clientY: 40,
      pointerId: 7,
      currentTarget: el,
      isTrusted,
    } as unknown as PointerEvent,
    (e) => moves.push([e.clientX - 100, e.clientY - 40]),
    done,
    slop,
  )
  const fire = (...args: Parameters<typeof event>) => el.dispatchEvent(event(...args))
  return { el, moves, done, fire, cancel }
}

describe('captured pointer', () => {
  let frames: Map<number, FrameRequestCallback>
  const paint = () => {
    const pending = [...frames.values()]
    frames.clear()
    for (const callback of pending) callback(10)
  }

  beforeEach(() => {
    frames = new Map()
    let id = 0
    vi.stubGlobal('window', new EventTarget())
    vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => {
      frames.set(id, fn)
      return id++
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
  })
  afterEach(() => vi.unstubAllGlobals())

  it('allows the render benchmark to exercise a drag without taking a hardware pointer', () => {
    const { el, fire, moves } = start(3, false)
    fire('pointermove', 114, 80)
    paint()
    fire('pointercancel')
    expect(el.setPointerCapture).not.toHaveBeenCalled()
    expect(moves).toEqual([[14, 40]])
  })

  it('batches uncaptured moves and cancels a pending paint on drop', () => {
    const render = vi.fn()
    const updates = pointerFrame(render)
    const last = { clientX: 18 } as PointerEvent
    updates.queue({ clientX: 9 } as PointerEvent)
    updates.queue(last)
    expect(frames.size).toBe(1)
    paint()
    expect(render).toHaveBeenCalledExactlyOnceWith(last)
    updates.queue(last)
    updates.cancel()
    paint()
    expect(render).toHaveBeenCalledTimes(1)
  })

  it('keeps the full movement when released before the first paint', () => {
    const { fire, moves, done } = start()
    fire('pointermove', 144, 68)
    fire('pointerup', 176, 88)
    paint()
    expect(moves).toEqual([[76, 48]])
    expect(done).toHaveBeenCalledExactlyOnceWith(false)
  })

  it('paints just the last point per frame, including when the frame ID is zero', () => {
    const { fire, moves } = start()
    for (let x = 103; x <= 200; x++) fire('pointermove', x, 70)
    expect(frames.size).toBe(1)
    paint()
    expect(moves).toEqual([[100, 30]])
    fire('pointermove', 201, 70)
    paint()
    fire('pointerup', 201, 70)
    expect(moves).toEqual([
      [100, 30],
      [101, 30],
    ])
  })

  it('ignores click jitter but allows dragging back through the start', () => {
    const { fire, moves } = start()
    fire('pointermove', 101, 42)
    paint()
    expect(moves).toEqual([])
    fire('pointermove', 100, 43)
    paint()
    fire('pointerup', 100, 40)
    expect(moves).toEqual([
      [0, 3],
      [0, 0],
    ])
  })

  it('ignores other pointers and no-op presses', () => {
    const { fire, done, moves, el } = start(0)
    fire('pointermove', 310, 420, 9)
    fire('pointerup', 300, 300, 9)
    fire('lostpointercapture', 0, 0, 9)
    paint()
    expect(el.setPointerCapture).toHaveBeenCalledWith(7)
    expect(done).not.toHaveBeenCalled()
    fire('pointerup', 100, 40)
    expect(moves).toEqual([])
  })

  it.each(['pointercancel', 'lostpointercapture', 'blur', 'destroy'])(
    'releases pending work on %s without jumping to the cancellation coordinates',
    (reason) => {
      const { fire, done, moves, cancel } = start()
      fire('pointermove', 210, 70)
      paint()
      fire('pointermove', 235, 90)
      if (reason === 'blur') window.dispatchEvent(new Event(reason))
      else if (reason === 'destroy') cancel()
      else fire(reason)
      fire('pointermove', 245, 100)
      fire('pointerup', 240, 130)
      paint()
      cancel()
      expect(moves).toEqual([[110, 30]])
      expect(done).toHaveBeenCalledExactlyOnceWith(true)
    },
  )
})

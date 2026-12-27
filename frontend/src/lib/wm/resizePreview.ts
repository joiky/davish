import type { Rect } from './geometry'

/** Paint ahead of the bottom and trailing edges while resizing. */
export const RESIZE_OVERSCAN = 192

export interface ResizePreview {
  w: number
  h: number
  /** Undefined until width changes. Vertical gestures can skip the column layer. */
  dx: number | undefined
  dy: number
  /** Scale the frame to the pointer, then undo that scale on its contents. */
  scale: string
  inverse: string
}

/**
 * Keep a stable layout while the pointer moves. A short pause fits the real
 * contents even if the button is still down. Refresh on large changes too,
 * bounding the strip of newly exposed or clipped content on long drags.
 */
export function resizePreview(start: Rect, paint: (preview: ResizePreview | null) => void) {
  let base = start
  let sliding = false
  let frame: number | undefined

  function cancelFit() {
    if (frame !== undefined) cancelAnimationFrame(frame)
    frame = undefined
  }

  function fit(target: Rect) {
    base = target
    sliding = false
    paint(null)
  }

  return {
    move(target: Rect) {
      cancelFit()
      const dx = target.w - base.w
      const dy = target.h - base.h
      if (!dx && !dy) {
        fit(target)
        return
      }
      sliding ||= dx !== 0
      // Rebase just the axis that ran out of painted space. Keep the same
      // columns mounted across the step, including on a diagonal drag.
      if (Math.abs(dx) >= Math.min(RESIZE_OVERSCAN, base.w / 3)) base = { ...base, w: target.w }
      if (Math.abs(dy) >= Math.min(RESIZE_OVERSCAN, base.h / 2)) base = { ...base, h: target.h }
      paint({
        w: base.w,
        h: base.h,
        dx: sliding ? target.w - base.w : undefined,
        dy: target.h - base.h,
        scale: `${target.w / base.w} ${target.h / base.h}`,
        inverse: `${base.w / target.w} ${base.h / target.h}`,
      })
      // A single slow frame can exceed the idle delay. Give a queued pointer
      // update a chance to cancel the fit before doing another full layout.
      const deadline = performance.now() + 80
      let first = true
      function settle(now: number) {
        if (!first && now >= deadline) {
          frame = undefined
          fit(target)
          return
        }
        first = false
        frame = requestAnimationFrame(settle)
      }
      frame = requestAnimationFrame(settle)
    },
    stop() {
      cancelFit()
      paint(null)
    },
  }
}

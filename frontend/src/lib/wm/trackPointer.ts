/** Keep the latest sample until the next paint, including for drags
 * which listen on the whole window instead of capturing a pointer. */
export function pointerFrame(paint: (event: PointerEvent) => void) {
  let frame: number | undefined
  let pending: PointerEvent | undefined
  function run() {
    frame = undefined
    const event = pending
    pending = undefined
    if (event) paint(event)
  }
  return {
    queue(event: PointerEvent) {
      pending = event
      frame ??= requestAnimationFrame(run)
    },
    cancel() {
      if (frame !== undefined) cancelAnimationFrame(frame)
      frame = undefined
      pending = undefined
    },
  }
}

/**
 * One captured pointer, one paint per frame. Measure travel from the original
 * press, even when the whole gesture fits between two frames. A cancellation
 * has no usable coordinates, so it must never act like a drop at (0, 0).
 */
export function trackPointer(
  down: PointerEvent,
  move: (event: PointerEvent) => void,
  finish: (cancelled: boolean) => void,
  slop = 0,
): () => void {
  const el = down.currentTarget as HTMLElement
  const id = down.pointerId
  // The render bench dispatches the same events without a hardware pointer.
  if (down.isTrusted) el.setPointerCapture(id)
  const controller = new AbortController()
  const { signal } = controller
  const updates = pointerFrame(paint)
  let last = down

  function paint(event: PointerEvent) {
    const dx = event.clientX - last.clientX
    const dy = event.clientY - last.clientY
    if ((!dx && !dy) || (last === down && Math.hypot(dx, dy) < slop)) return
    last = event
    move(event)
  }

  function queue(event: PointerEvent) {
    if (event.pointerId !== id) return
    updates.queue(event)
  }

  function end(event?: PointerEvent) {
    if (signal.aborted || (event && event.pointerId !== id)) return
    controller.abort()
    updates.cancel()
    if (down.isTrusted && el.hasPointerCapture(id)) el.releasePointerCapture(id)
    if (event?.type === 'pointerup') paint(event)
    finish(event?.type !== 'pointerup')
  }

  const cancel = () => end()
  el.addEventListener('pointermove', queue, { signal })
  el.addEventListener('pointerup', end, { signal })
  el.addEventListener('pointercancel', end, { signal })
  el.addEventListener('lostpointercapture', end, { signal })
  window.addEventListener('blur', cancel, { signal })
  return cancel
}

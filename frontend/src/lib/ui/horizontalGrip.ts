import { onDestroy } from 'svelte'

import { trackPointer } from '../wm/trackPointer'

interface Resize {
  move: (x: number) => void
  finish: (cancelled: boolean) => void
}

/** Measure the layout once on press, update once per paint, save on drop. */
export function horizontalGrip() {
  let cancel: (() => void) | undefined
  onDestroy(() => cancel?.())
  return (e: PointerEvent, begin: () => Resize | undefined) => {
    if (e.button !== 0 || !e.isPrimary || cancel) return
    e.preventDefault()
    const resize = begin()
    if (!resize) return
    cancel = trackPointer(
      e,
      (ev) => resize.move(ev.clientX),
      (cancelled) => {
        cancel = undefined
        resize.finish(cancelled)
      },
    )
  }
}

<script lang="ts">
  import { onDestroy, type Snippet, untrack } from 'svelte'

  import { t } from '../i18n'
  import { dockTile, GENIE_MS, ms, windowZoom } from '../motion'
  import { setWindowContext } from './context'
  import {
    clampRect,
    type Edge,
    type Rect,
    resizeRect,
    snapTransform,
    snapZone,
    zoneRect,
  } from './geometry'
  import { genieFrame } from './genie'
  import { resizePreview, type ResizePreview } from './resizePreview'
  import { trackPointer } from './trackPointer'
  import { servers } from '../stores/servers.svelte'
  import { settings } from '../stores/settings.svelte'
  import { pageVisible } from './pageVisible.svelte'
  import { type WindowState, wm } from './windowManager.svelte'

  interface Props {
    win: WindowState
    focused: boolean
    theme: 'light' | 'dark'
    children: Snippet
  }

  let { win, focused, theme, children }: Props = $props()

  // A gesture paints just this window. The shared workspace sees the drop once.
  let preview = $state.raw<Rect | null>(null)
  let layer = $state.raw<ResizePreview | null>(null)
  let resizing = $state(false)
  const frame = $derived(preview ?? wm.frame(win))
  // On whole device pixels: a window at x = 230.5 draws its text and icons
  // between pixels, which looks soft.
  const px = (v: number) => Math.round(v * devicePixelRatio) / devicePixelRatio
  // A drag is the only time the window needs its own layer; keeping one all
  // the time lets WebKit reuse a raster made mid-animation, blurring icons.
  let cancel: (() => void) | undefined
  onDestroy(() => {
    cancel?.()
    snapAnimation?.cancel()
  })
  const edges: Edge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']
  /** Pointer travel before a title-bar press counts as a drag. */
  const DRAG_SLOP = 3

  let el = $state<HTMLElement>()

  // A width/height transition would reflow every app, chart and list at
  // every intermediate size. Lay out once and let the compositor animate.
  let snapAnimation: Animation | undefined
  $effect.pre(() => {
    void win.snap
    if (!win.animating || win.minimized || !el) {
      snapAnimation?.cancel()
      return
    }
    const duration = ms(260)
    if (!duration) return
    const from = el.getBoundingClientRect()
    const transform = snapTransform(
      from,
      untrack(() => wm.frame(win)),
    )
    snapAnimation?.cancel()
    if (!transform) return
    snapAnimation = el.animate(
      [
        { transform, transformOrigin: '0 0' },
        { transform: 'none', transformOrigin: '0 0' },
      ],
      { duration, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
    )
  })

  // Minimize and restore pour the window into its dock tile and back out
  // (the genie); the .minimized class hides it once the animation is over.
  let wasMinimized = untrack(() => win.minimized)
  $effect(() => {
    const minimized = win.minimized
    if (minimized === wasMinimized) return
    wasMinimized = minimized
    untrack(() => genie(minimized))
  })

  function genie(minimizing: boolean) {
    const tile = dockTile(win.appId)
    const duration = ms(GENIE_MS)
    if (!el || !tile || duration === 0) return
    const box = { x: frame.x, y: frame.y, width: frame.w, height: frame.h }
    const target = tile.getBoundingClientRect()
    if (tile.closest('[data-pos]')?.getAttribute('data-pos') !== 'bottom') {
      // The funnel pours downward only: toward a Dock on another edge the
      // window shrinks into its tile instead.
      const dx = target.x + target.width / 2 - (box.x + box.width / 2)
      const dy = target.y + target.height / 2 - (box.y + box.height / 2)
      const small = Math.max(target.width / box.width, 0.05)
      const frames = [
        { transform: 'none', opacity: 1 },
        { transform: `translate(${dx}px, ${dy}px) scale(${small})`, opacity: 0 },
      ]
      el.animate(minimizing ? frames : frames.reverse(), {
        duration,
        easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
      })
      return
    }
    const steps = 24
    const keyframes = Array.from({ length: steps + 1 }, (_, i) => {
      const f = genieFrame(box, target, minimizing ? i / steps : 1 - i / steps)
      return { transformOrigin: '0 0', ...f }
    })
    el.animate(keyframes, { duration, easing: 'linear' })
  }

  function isControl(target: EventTarget | null) {
    return target instanceof Element && target.closest('button, input, [data-no-drag]') !== null
  }

  function startDrag(e: PointerEvent) {
    if (e.button !== 0 || !e.isPrimary || cancel || isControl(e.target)) return
    const mode = settings.windowDrag
    const original = { rect: win.rect, snap: win.snap }
    let start: Rect | undefined
    let rect: Rect
    let zone: ReturnType<typeof snapZone> = null

    cancel = trackPointer(
      e,
      (ev) => {
        if (!start) {
          // Use the grab point, not the first frame's pointer position. A quick
          // drag can cross the threshold and reach an edge before that frame.
          start = wm.unsnapForDrag(win.id, e.clientX) ?? frame
          wm.dragLite = mode === 'simple'
        }
        rect = clampRect(
          { ...start, x: start.x + ev.clientX - e.clientX, y: start.y + ev.clientY - e.clientY },
          wm.area,
          wm.screen,
        )
        if (mode === 'outline') wm.dragOutline = rect
        else preview = rect
        const next = snapZone(ev.clientX, ev.clientY, wm.area)
        if (zone !== next) {
          zone = next
          wm.snapPreview = zone ? zoneRect(zone, wm.area) : null
        }
      },
      (cancelled) => {
        cancel = undefined
        if (!start) return
        preview = null
        wm.snapPreview = wm.dragOutline = null
        wm.dragLite = false
        if (cancelled) {
          win.rect = original.rect
          win.snap = original.snap
        } else if (zone) {
          wm.snap(win.id, zone)
        } else {
          wm.setRect(win.id, rect)
          wm.commit(win.id)
        }
      },
      DRAG_SLOP,
    )
  }

  function startResize(e: PointerEvent, edge: Edge) {
    if (e.button !== 0 || !e.isPrimary || cancel) return
    // Without this a fast drag starts a text selection in the content the
    // pointer crosses before the capture holds it.
    e.preventDefault()
    e.stopPropagation()
    wm.unsnapInPlace(win.id)
    const start = wm.frame(win)
    const outline = settings.windowDrag === 'outline'
    // Files counter-scales its surface so a resize needn't lay out each row
    // on every frame. Other apps still receive each live size.
    const surface =
      !outline && win.appId === 'files' ? resizePreview(start, (p) => (layer = p)) : null
    let target: Rect | undefined
    cancel = trackPointer(
      e,
      (ev) => {
        const rect = resizeRect(start, edge, ev.clientX - e.clientX, ev.clientY - e.clientY)
        target = clampRect(rect, wm.area, wm.screen)
        resizing = true
        if (outline) wm.dragOutline = target
        else {
          preview = target
          surface?.move(target)
        }
      },
      (cancelled) => {
        cancel = undefined
        surface?.stop()
        if (target && !cancelled) {
          wm.setRect(win.id, target)
          wm.commit(win.id)
        }
        if (outline) wm.dragOutline = null
        resizing = false
        preview = null
      },
    )
  }

  setWindowContext({
    get win() {
      return win
    },
    get focused() {
      return focused
    },
    get theme() {
      return theme
    },
    get showing() {
      return !win.minimized && win.serverID === servers.activeId && pageVisible.visible
    },
    get resizing() {
      // Reduced motion has no transition to wait for before fitting the grid.
      return resizing || (win.animating && ms(1) > 0)
    },
    get resizePreview() {
      return layer
    },
    startDrag,
    toggleMaximize(e: MouseEvent) {
      if (!isControl(e.target)) wm.toggleMaximize(win.id)
    },
  })
</script>

<section
  class="window {theme === 'dark' ? 'glass-dark' : 'glass glass-strong'}"
  class:inactive={!focused}
  class:minimized={win.minimized}
  class:snapped={win.snap !== null}
  class:animating={win.animating}
  class:moving={preview !== null}
  class:resizing={resizing && preview !== null}
  aria-label={t.window.label(win.title)}
  aria-hidden={win.minimized}
  data-window={win.id}
  style:translate="{px(frame.x)}px {px(frame.y)}px"
  style:width="{layer?.w ?? frame.w}px"
  style:height="{layer?.h ?? frame.h}px"
  style:scale={layer?.scale}
  style:z-index={win.z}
  bind:this={el}
  onpointerdowncapture={() => wm.focus(win.id)}
  in:windowZoom|global={{ appId: win.appId }}
  out:windowZoom|global={{ out: true, appId: win.appId }}
>
  {@render children()}
  {#if win.snap === null}
    {#each edges as edge (edge)}
      <div
        class="handle {edge}"
        aria-hidden="true"
        onpointerdown={(e) => startResize(e, edge)}
      ></div>
    {/each}
  {/if}
</section>

<style>
  .window {
    position: absolute;
    top: 0;
    left: 0;
    display: flex;
    flex-direction: column;
    border-radius: var(--window-radius);
    overflow: hidden;
    /* Apps lay out by their window's width, not the screen's: a snapped window is narrow on any screen. */
    container: window / inline-size;
    transform-origin: center;
    transition:
      opacity var(--dur) var(--ease-out),
      transform var(--dur-slow) var(--ease-out),
      box-shadow var(--dur) var(--ease-out),
      visibility 0s;
  }

  .window.animating,
  .window.moving {
    will-change: translate, transform;
  }

  .window.animating {
    transition:
      opacity var(--dur) var(--ease-out),
      box-shadow var(--dur) var(--ease-out);
  }

  .window.snapped {
    border-radius: 0;
  }

  /* Changing the blur surface's size rasterizes it again each frame. Only
     the window being resized uses a solid backing until the pointer lifts. */
  .window.resizing {
    transform-origin: top left;
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
    background: var(--content-bg);
    box-shadow: 0 4px 12px rgb(0 0 0 / 20%);
    transition: none;
  }

  .window.resizing.glass-dark {
    background: var(--term-bg-solid);
  }

  .glass.inactive {
    box-shadow: var(--glass-shadow-inactive);
  }

  .glass-dark.inactive {
    box-shadow: var(--glass-dark-shadow-inactive);
  }

  /* Minimized: hidden once the genie has poured it into the dock (300ms),
     and no input meanwhile. */
  .window.minimized {
    opacity: 0;
    pointer-events: none;
    visibility: hidden;
    transition: visibility 0s linear 300ms;
  }

  .handle {
    position: absolute;
    z-index: 10;
    touch-action: none;
  }

  .n,
  .s {
    left: 6px;
    right: 6px;
    height: 6px;
    cursor: ns-resize;
  }
  .e,
  .w {
    top: 6px;
    bottom: 6px;
    width: 6px;
    cursor: ew-resize;
  }
  .n {
    top: 0;
  }
  .s {
    bottom: 0;
  }
  .e {
    right: 0;
  }
  .w {
    left: 0;
  }

  .ne,
  .nw,
  .se,
  .sw {
    width: 12px;
    height: 12px;
  }
  .ne {
    top: 0;
    right: 0;
    cursor: nesw-resize;
  }
  .sw {
    bottom: 0;
    left: 0;
    cursor: nesw-resize;
  }
  .nw {
    top: 0;
    left: 0;
    cursor: nwse-resize;
  }
  .se {
    bottom: 0;
    right: 0;
    cursor: nwse-resize;
  }
</style>

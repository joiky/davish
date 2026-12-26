import type { Terminal } from '@xterm/xterm'

type KeyHandler = (event: KeyboardEvent) => boolean
const printable = /^[ -~]$/

// Only the preceding event can be part of the same stroke. There is no
// time window or string deduplication: two insertions of 'l' mean 'll'.
type Stroke =
  | { type: 'input'; char: string; sent: boolean }
  | { type: 'keydown' }
  | { type: 'keypress' | 'paired'; char: string }

// xterm 6 has no public signal for the turn between compositionend and
// sending its text. If the helper changes, leave composition to xterm.
type Internals = {
  _core?: {
    _compositionHelper?: {
      _isSendingComposition?: boolean
      _compositionPosition?: { end: number }
    }
  }
}

/**
 * WebKit can insert text *before* its keydown (229), without composing.
 * While another key is down xterm 6 ignores that input as a duplicate. Its
 * delayed textarea diff then starts too late to see it (xterm.js #6045).
 * A diff scheduled for a keydown-first stroke can also pick up the next
 * stroke. Handle both orders locally in this terminal, after open().
 */
export function macKeyHandler(term: Terminal, allow: KeyHandler): KeyHandler {
  const area = term.textarea
  const root = term.element
  if (!area || !root) return allow
  const ime = (term as unknown as Internals)._core?._compositionHelper

  let stroke: Stroke | undefined
  let composing = false

  function clear() {
    stroke = undefined
  }

  area.addEventListener('compositionstart', () => {
    clear()
    composing = true
  })
  function reset() {
    clear()
    composing = false
  }
  area.addEventListener('compositionend', reset)
  area.addEventListener('blur', reset)
  area.addEventListener('paste', clear)

  // Capture on xterm's own root, before its textarea listener can emit data.
  // Both elements and the subscription live only as long as this terminal.
  root.addEventListener(
    'input',
    (e) => {
      const previous = stroke
      clear()
      if (composing || e.target !== area || e.isComposing) return
      if (!e.composed || e.inputType !== 'insertText' || !e.data) return
      if (previous?.type === 'keypress' && previous.char === e.data) return
      const afterKey = previous?.type === 'keydown'
      if (!afterKey && !printable.test(e.data)) return

      // The deferred IME commit includes appended text. If Enter or a
      // normal key flushes it early, xterm uses the cached end instead.
      // Keep both reads identical, and leave the single send to xterm.
      const commit = ime?._isSendingComposition && ime._compositionPosition
      if (commit) commit.end = area.value.length
      if (commit || afterKey) e.stopImmediatePropagation()
      if (afterKey) {
        // Send what was inserted, never the key name (e.g. full-width text).
        stroke = { type: 'paired', char: e.data }
        if (!commit) term.input(e.data)
      } else {
        stroke = { type: 'input', char: e.data, sent: Boolean(commit) }
      }
    },
    true,
  )
  term.onData((data) => {
    if (stroke?.type === 'input' && stroke.char === data) stroke.sent = true
  })

  return (e) => {
    const previous = stroke
    clear()
    if (!allow(e)) return false
    if (e.type === 'keypress') {
      // Like xterm, prefer charCode when the browser has no key name.
      const char = e.charCode ? String.fromCharCode(e.charCode) : e.key
      if (previous?.type === 'paired' && previous.char === char) return false
      stroke = { type: 'keypress', char }
      return true
    }
    if (e.type !== 'keydown' || e.keyCode !== 229) return true
    // A Process key before compositionstart must not start a second diff
    // of the same composition. Leave the browser's default action intact.
    if (!composing && e.isComposing && e.key === 'Process') return false
    if (composing || e.isComposing || e.ctrlKey || e.altKey || e.metaKey) return true
    if (!printable.test(e.key)) return true

    // Skip the delayed diff even if xterm already sent this letter: the diff
    // could otherwise pick up the *next* letter and send it twice.
    if (previous?.type === 'input' && previous.char === e.key) {
      stroke = { type: 'paired', char: e.key }
      if (!previous.sent) term.input(e.key)
    } else {
      stroke = { type: 'keydown' }
    }
    return false
  }
}

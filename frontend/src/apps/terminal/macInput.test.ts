import { Terminal } from '@xterm/xterm'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { shellKeys } from './keyGate'
import { macKeyHandler } from './macInput'

// Exercise xterm 6's actual keyboard and input listeners in Node. Only the
// DOM and the IME helper (which normally measures the screen) are stand-ins.
const terminals: Terminal[] = []
afterEach(() => {
  for (const t of terminals.splice(0)) t.dispose()
})

function keyboard(isCommand = (_e: KeyboardEvent) => false) {
  const term = new Terminal()
  terminals.push(term)
  const area = Object.assign(new EventTarget(), {
    value: '',
    focus() {},
    classList: { remove() {} },
  })
  // Like xterm's CompositionHelper, a non-IME key flushes a pending
  // composition up to the last recorded end before sending the key.
  const helper = {
    _isSendingComposition: false,
    _compositionPosition: { end: 0 },
    compositionstart() {},
    compositionend() {
      this._isSendingComposition = true
      this._compositionPosition.end = area.value.length
    },
    keydown: vi.fn((e: KeyboardEvent) => {
      if (e.keyCode === 229) return false
      if (helper._isSendingComposition) {
        helper._isSendingComposition = false
        term.input(area.value.slice(0, helper._compositionPosition.end))
      }
      return true
    }),
  }
  const core = (term as unknown as { _core: { _bindKeys(): void } })._core
  Object.assign(core, {
    element: area,
    textarea: area,
    _compositionHelper: helper,
  })
  const allow = shellKeys(isCommand)
  term.attachCustomKeyEventHandler(macKeyHandler(term, allow))
  core._bindKeys()
  const sent: string[] = []
  term.onData((data) => sent.push(data))

  function dispatch(type: string, props = {}) {
    const e = new Event(type, { bubbles: true, cancelable: true, composed: true })
    area.dispatchEvent(Object.assign(e, props))
    return e
  }
  function key(type: string, key: string, props: Partial<KeyboardEvent> = {}) {
    const code = key.toUpperCase().charCodeAt(0)
    return dispatch(type, {
      key,
      code: 'Key' + key.toUpperCase(),
      keyCode: code,
      charCode: type === 'keypress' ? key.charCodeAt(0) : 0,
      ...props,
    })
  }
  function insert(data: string, props: Partial<InputEvent> = {}) {
    area.value += data
    dispatch('input', { inputType: 'insertText', data, ...props })
  }
  // WebKit can insert text before its keydown, even outside composition.
  function type(letter: string) {
    insert(letter)
    key('keydown', letter, { keyCode: 229 })
  }
  return { dispatch, key, insert, type, sent, ime: helper.keydown }
}

describe('macOS terminal input', () => {
  it('leaves the existing handler in place if there is no textarea', () => {
    const term = new Terminal()
    terminals.push(term)
    const allow = () => true
    expect(macKeyHandler(term, allow)).toBe(allow)
  })

  it('sends docker in order when c arrives before o is released', () => {
    const k = keyboard()
    k.key('keydown', 'd')
    k.key('keyup', 'd')
    k.type('o')
    k.type('c')
    k.key('keyup', 'o')
    k.key('keyup', 'c')
    for (const c of 'ker') k.key('keydown', c)
    k.key('keydown', 'Enter', { keyCode: 13 })
    expect(k.sent.join('')).toBe('docker\r')
  })

  it('sends repeated letters exactly once per insertion, including autorepeat', () => {
    const k = keyboard()
    k.type('l')
    k.type('l')
    k.insert('l')
    k.key('keydown', 'l', { keyCode: 229, repeat: true })
    k.key('keypress', 'l')
    expect(k.sent).toEqual(['l', 'l', 'l'])
    // Even the first, already emitted key must skip xterm's delayed diff:
    // it could otherwise send the following insertion a second time.
    expect(k.ime).not.toHaveBeenCalled()
  })

  it('ignores a trailing keypress identified only by its character code', () => {
    const k = keyboard()
    k.type('d')
    k.key('keypress', 'd', { key: 'Unidentified' })
    expect(k.sent).toEqual(['d'])
  })

  it('ignores a trailing keypress with only the key name', () => {
    const k = keyboard()
    k.type('e')
    k.key('keypress', 'e', { charCode: 0, keyCode: 101 })
    expect(k.sent).toEqual(['e'])
  })

  it('keeps the next early letter if the previous keypress had no input event', () => {
    const k = keyboard()
    k.key('keydown', 'A', { shiftKey: true })
    k.key('keypress', 'A', { shiftKey: true })
    k.type('b')
    expect(k.sent.join('')).toBe('Ab')
  })

  it('keeps digits, spaces and punctuation in a burst out of the delayed diff', () => {
    const k = keyboard()
    const command = 'ls -la 123abc && echo ok'
    for (const c of command) k.type(c)
    expect(k.sent.join('')).toBe(command)
    expect(k.ime).not.toHaveBeenCalled()
  })

  it('keeps ordinary keydown and keypress input intact', () => {
    const k = keyboard()
    k.key('keydown', 'a')
    k.key('keydown', 'B', { shiftKey: true })
    k.key('keypress', 'B', { shiftKey: true })
    k.insert('B')
    k.key('keyup', 'B')
    k.type('c')
    k.key('keydown', 'Backspace', { keyCode: 8 })
    expect(k.sent).toEqual(['a', 'B', 'c', '\x7f'])
  })

  it('leaves Chinese composition and its commit to the IME', () => {
    const k = keyboard()
    k.key('keydown', 'Process', { keyCode: 229 })
    k.dispatch('compositionstart')
    k.type('n')
    k.insert('i', { isComposing: true, inputType: 'insertCompositionText' })
    k.key('keydown', 'i', { isComposing: true, keyCode: 229 })
    k.dispatch('compositionend', { data: '你' })
    expect(k.sent).toEqual([])
    expect(k.ime).toHaveBeenCalledTimes(3)
  })

  it('avoids a second textarea diff when the IME reports Process before compositionstart', () => {
    const k = keyboard()
    const first = k.key('keydown', 'Process', { isComposing: true, keyCode: 229 })
    expect(first.defaultPrevented).toBe(false)
    expect(k.ime).not.toHaveBeenCalled()
    k.dispatch('compositionstart')
    k.insert('中文', { isComposing: true, inputType: 'insertCompositionText' })
    k.dispatch('compositionend', { data: '中文' })
    k.type('c')
    k.type('d')
    k.key('keydown', 'x')
    expect(k.sent.join('')).toBe('中文cdx')
  })

  it.each([false, true])('does not echo text pending in an IME commit (released: %s)', (up) => {
    const k = keyboard()
    k.key('keydown', 'Process', { keyCode: 229 })
    k.dispatch('compositionstart')
    k.insert('你', { inputType: 'insertCompositionText', isComposing: true })
    k.dispatch('compositionend', { data: '你' })
    if (up) k.key('keyup', 'Process')
    k.type('a')
    // No premature echo. Enter flushes the commit before the carriage return.
    expect(k.sent).toEqual([])
    k.key('keydown', 'Enter', { keyCode: 13 })
    expect(k.sent.join('')).toBe('你a\r')
  })

  it('keeps shortcuts with the app and sends Ctrl+C to the shell', () => {
    const k = keyboard((e) => e.metaKey && e.key === 't')
    k.key('keydown', 'a')
    k.insert('t')
    const shortcut = k.key('keydown', 't', { keyCode: 229, metaKey: true })
    k.key('keypress', 't', { metaKey: true })
    k.key('keyup', 't')
    k.key('keydown', 'c', { ctrlKey: true })
    expect(shortcut.defaultPrevented).toBe(false)
    expect(k.sent).toEqual(['a', '\x03'])
  })

  it.each(['ctrlKey', 'altKey', 'metaKey', 'isComposing'])(
    'does not synthesize text for a key with %s',
    (flag) => {
      const k = keyboard()
      k.key('keydown', 'a')
      k.insert('b')
      k.key('keydown', 'b', { keyCode: 229, [flag]: true })
      expect(k.sent).toEqual(['a'])
      expect(k.ime).toHaveBeenCalledTimes(2)
    },
  )

  it('does not pair a key with paste, composed text, or a different insertion', () => {
    const k = keyboard()
    k.key('keydown', 'a')
    k.insert('b', { inputType: 'insertFromPaste' })
    k.key('keydown', 'b', { keyCode: 229 })
    k.key('keydown', 'c')
    k.type('字')
    k.key('keydown', 'd')
    k.insert('e')
    k.key('keydown', 'f', { keyCode: 229 })
    expect(k.sent).toEqual(['a', 'c', 'd'])
  })

  it.each(['before', 'after'])(
    'sends each letter once with the second input %s keydown',
    (order) => {
      const k = keyboard()
      k.key('keydown', 'a', { keyCode: 229 })
      expect(k.sent).toEqual([])
      k.insert('a')
      if (order === 'before') k.type('b')
      else {
        k.key('keydown', 'b', { keyCode: 229 })
        k.insert('b')
      }
      k.key('keydown', 'Enter', { keyCode: 13 })
      expect(k.sent.join('')).toBe('ab\r')
      // A delayed diff for 'a' would see 'b' as well, or miss both after Enter.
      expect(k.ime).toHaveBeenCalledOnce()
    },
  )

  it('waits for each insertion with keydown-first autorepeat', () => {
    const k = keyboard()
    k.key('keydown', 'b', { keyCode: 229 })
    k.insert('b')
    k.key('keydown', 'b', { keyCode: 229, repeat: true })
    expect(k.sent).toEqual(['b'])
    k.insert('b')
    k.key('keypress', 'b')
    expect(k.sent).toEqual(['b', 'b'])
  })

  it('uses the actual input for full-width punctuation after a printable 229 key', () => {
    const k = keyboard()
    k.key('keydown', ',', { keyCode: 229 })
    k.insert('，')
    expect(k.sent).toEqual(['，'])
  })

  it('keeps overlapping strokes local to each terminal', () => {
    const first = keyboard()
    const second = keyboard()
    first.key('keydown', 'a')
    first.insert('b')
    second.key('keydown', 'b', { keyCode: 229 })
    expect(second.sent).toEqual([])
    first.key('keydown', 'b', { keyCode: 229 })
    second.insert('b')
    expect(first.sent.join('')).toBe('ab')
    expect(second.sent.join('')).toBe('b')
  })

  it('does not guess text from a printable key that starts composition', () => {
    const k = keyboard()
    k.key('keydown', 'n', { keyCode: 229 })
    k.dispatch('compositionstart')
    k.insert('你', { isComposing: true, inputType: 'insertCompositionText' })
    k.dispatch('compositionend', { data: '你' })
    k.key('keydown', 'a', { keyCode: 229 })
    k.insert('a')
    expect(k.sent).toEqual([])
    k.key('keydown', 'Enter', { keyCode: 13 })
    expect(k.sent.join('')).toBe('你a\r')
  })

  it.each(['blur', 'paste', 'compositionstart', 'compositionend'])(
    'forgets unmatched text on %s',
    (event) => {
      const k = keyboard()
      k.key('keydown', 'a')
      k.insert('b')
      k.dispatch(event)
      k.key('keydown', 'b', { keyCode: 229 })
      expect(k.sent).toEqual(['a'])
    },
  )
})

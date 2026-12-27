import type { IMarker, Terminal } from '@xterm/xterm'

// prompt.bash and prompt.zsh send the shell's time, not the client's.
// A marker follows its prompt through reflow and scrollback eviction.
export function installPromptClock(term: Terminal) {
  let last: IMarker | undefined
  term.parser.registerOscHandler(7762, (time) => {
    const buffer = term.buffer.active
    if (buffer.type !== 'normal' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return true
    const cursor = buffer.baseY + buffer.cursorY
    let row = cursor
    while (row > buffer.baseY && buffer.getLine(row)?.isWrapped) row--
    if (last?.line === row || buffer.getLine(row)?.getCell(0)?.getChars() !== '\ue0b6') return true
    const marker = term.registerMarker(row - cursor)
    last = marker
    const clock = term.registerDecoration({ marker, anchor: 'right', x: 1, width: 7 })
    clock?.onRender((el) => {
      if (el.style.display === 'none') return
      const line = buffer.getLine(marker.line)
      // Avoid covering a wrapped path, exit status, or output after a screen clear.
      const visible =
        term.cols >= 10 &&
        line?.getCell(0)?.getChars() === '\ue0b6' &&
        !buffer.getLine(marker.line + 1)?.isWrapped &&
        !line.translateToString(true, term.cols - 9)
      el.style.visibility = visible ? 'visible' : 'hidden'
      if (!visible) return
      if (!el.textContent) {
        el.classList.add('prompt-clock')
        el.textContent = '\uf017 ' + time
        el.style.pointerEvents = 'none'
        el.style.color = 'rgb(164,169,182)'
        el.style.whiteSpace = 'pre'
      }
      el.style.fontFamily = term.options.fontFamily ?? 'monospace'
      el.style.fontSize = term.options.fontSize + 'px'
    })
    return true
  })
}

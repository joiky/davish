import { Terminal } from '@xterm/xterm'
import { expect, it, vi } from 'vitest'
import { installPromptClock } from './promptClock'

it('anchors only valid Davish timestamps without padding or wrapping the prompt', async () => {
  const term = new Terminal({ cols: 32, rows: 8, allowProposedApi: true })
  const register = vi.spyOn(term, 'registerDecoration')
  const write = (data: string) => new Promise<void>((resolve) => term.write(data, resolve))
  const clock = (time: string) => '\x1b]7762;' + time + '\x07'
  try {
    installPromptClock(term)
    await write('output' + clock('14:30') + '\r\n\ue0b6 user@host' + clock('25:00'))
    expect(register).not.toHaveBeenCalled()
    await write(clock('13:57') + clock('14:00') + '\r\n❯ ')
    expect(register).toHaveBeenCalledTimes(1)
    expect(register.mock.calls[0]?.[0]).toMatchObject({ anchor: 'right', marker: { line: 1 } })
    term.resize(15, 8)
    expect(term.buffer.active.getLine(1)?.translateToString(true)).toBe('\ue0b6 user@host')
    expect(term.buffer.active.getLine(2)?.translateToString(true)).toBe('❯ ')
  } finally {
    term.dispose()
  }
})

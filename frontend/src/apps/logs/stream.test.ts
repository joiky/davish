import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { LogsLine, LogsEnd } from '../../lib/api/events'
import type { LogsStarted } from '../../lib/api/logs'
import { follow } from './stream'

const api = vi.hoisted(() => ({
  start: vi.fn<() => Promise<LogsStarted>>(),
  stop: vi.fn<(id: string) => Promise<void>>().mockResolvedValue(undefined),
  offLine: vi.fn(),
  offEnd: vi.fn(),
  line: (_: LogsLine) => {},
  end: (_: LogsEnd) => {},
}))

vi.mock('../../lib/api/runtime', () => ({ hasRuntime: true }))
vi.mock('../../lib/api/events', () => ({
  onLogsLine(h: typeof api.line) {
    api.line = h
    return api.offLine
  },
  onLogsEnd(h: typeof api.end) {
    api.end = h
    return api.offEnd
  },
}))
vi.mock('../../lib/api/logs', () => ({ logsStart: api.start, logsStop: api.stop }))

describe('log subscription', () => {
  const lines = vi.fn()
  const end = vi.fn()
  const start = () => follow('server', { kind: 'journal', target: '' }, { lines, end })
  beforeEach(() => vi.clearAllMocks())

  it('replays only this stream and stops at its end even before the start call returns', async () => {
    api.start.mockResolvedValueOnce({ streamID: 'mine', sudo: '' })
    const pending = start()
    api.line({ streamID: 'other', lines: ['unrelated'] })
    api.line({ streamID: 'mine', lines: ['one', 'two'] })
    api.end({ streamID: 'other' })
    api.end({ streamID: 'mine' })
    api.line({ streamID: 'mine', lines: ['too late'] })
    await pending
    expect(lines).toHaveBeenCalledExactlyOnceWith(['one', 'two'])
    expect(end).toHaveBeenCalledOnce()
    expect(api.offLine).toHaveBeenCalledOnce()
    expect(api.offEnd).toHaveBeenCalledOnce()
  })

  it('detaches both handlers when starting fails', async () => {
    api.start.mockRejectedValueOnce(new Error('unavailable'))
    await expect(start()).rejects.toThrow('unavailable')
    expect(api.offLine).toHaveBeenCalledOnce()
    expect(api.offEnd).toHaveBeenCalledOnce()
  })

  it('releases live subscriptions immediately and stops a stream only once', async () => {
    api.start.mockResolvedValueOnce({ streamID: 'mine', sudo: '' })
    const live = await start()
    api.line({ streamID: 'other', lines: ['unrelated'] })
    api.line({ streamID: 'mine', lines: ['message'] })
    live.stop()
    live.stop()
    expect(lines).toHaveBeenCalledExactlyOnceWith(['message'])
    expect(api.offLine).toHaveBeenCalledOnce()
    expect(api.offEnd).toHaveBeenCalledOnce()
    expect(api.stop).toHaveBeenCalledExactlyOnceWith('mine')
  })
})

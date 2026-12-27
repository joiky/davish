import { describe, expect, it, vi } from 'vitest'
import { backend } from './backend'
import { Chats } from './chats.svelte'

function fixture() {
  const api = {
    ...backend,
    start: vi.fn(async () => 'session'),
    send: vi.fn(async () => {}),
    stop: vi.fn(async () => {}),
  }
  return { api, hub: new Chats(api) }
}

describe('global and terminal conversations', () => {
  it('shares one thread with its exact target and isolates unrelated tabs', async () => {
    const { hub, api } = fixture()
    const a = hub.create('a', 'tab1', false, 'codex')
    const b = hub.create('a', 'tab2', false, 'claude')
    expect(hub.show('a', 'tab1')).toBe(a)
    await hub.ask(a, 'why?')
    hub.show('a', 'tab2')
    hub.receive({ session: 'session', kind: 'text', text: 'answer' })
    hub.receive({ session: 'session', kind: 'done' })
    expect(a.turns[1]?.parts).toEqual([{ kind: 'text', text: 'answer' }])
    expect(b.turns).toEqual([])
    expect(api.start).toHaveBeenCalledTimes(1)
    expect(hub.show('b', 'tab1')).not.toBe(a)
  })
  it('does not send a question when its session was stopped during startup', async () => {
    const { hub, api } = fixture()
    const c = hub.create('a', '', true, 'agy')
    const pending = hub.ask(c, 'question')
    hub.stop(c)
    await pending
    expect(api.stop).toHaveBeenCalledWith('session')
    expect(api.send).not.toHaveBeenCalled()
    expect(c.busy).toBe(false)
  })
  it('protects saved turns and drops late events after a new chat', async () => {
    const { hub } = fixture()
    const c = hub.create('a', 'tab', true, 'agy')
    await hub.ask(c, 'earlier')
    const next = hub.create('a', 'tab')
    hub.receive({ session: 'session', kind: 'text', text: 'late' })
    expect(c.archived).toBe(true)
    expect(c.turns[1]?.parts).toEqual([])
    expect(hub.current('a', 'tab')).toBe(next)
    expect(hub.threads).toContain(c)
  })
})

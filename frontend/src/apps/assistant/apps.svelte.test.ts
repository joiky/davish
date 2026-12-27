import { describe, expect, it, vi } from 'vitest'
import { terminalRequests } from '../../lib/wm/intents.svelte'
import { wm } from '../../lib/wm/windowManager.svelte'
import { appMenus } from '../../lib/shell/menus.svelte'
import { servers } from '../../lib/stores/servers.svelte'
import { appLock } from '../../lib/stores/lock.svelte'
import { controlApp, listApps, requestedApp } from './apps'
import { Chats } from './chats.svelte'
import { backend } from './backend'

vi.mock('../../lib/shell/menuModel.svelte', () => ({ openApp: vi.fn() }))
const serverID = 'dangth-vps'
describe('scoped desktop actions', () => {
  it('only offers available apps, current menu entries and harmless layout actions', () => {
    const previous = servers.activeId
    servers.activeId = serverID
    expect(listApps('missing')).toEqual([])
    expect(controlApp(serverID, 'missing')).toBe('')
    expect(controlApp(serverID, 'files', '', '../relative')).toBe('')
    expect(controlApp(serverID, 'editor', '', '/etc/../other')).toBe('')
    expect(controlApp(serverID, 'logs', '', 'web\n.service')).toBe('')
    expect(requestedApp(serverID, 'open Docker')?.id).toBe('docker')
    expect(requestedApp(serverID, 'Do not open Docker')).toBeUndefined()
    expect(controlApp(serverID, 'files')).toBeTruthy()
    const win = wm.front('files', serverID)!
    const refresh = vi.fn(),
      run = vi.fn()
    const off = appMenus.add(win.id, {
      refresh,
      items: () => [
        { label: 'menu', command: 'files.newTab', run },
        { label: 'disabled', command: 'files.newFile', run, disabled: true },
        { label: 'other', command: 'files.delete', run },
      ],
    })
    try {
      const app = listApps(serverID).find((x) => x.app === 'files')
      expect(app?.actions).toContain('refresh')
      expect(app?.actions).toContain('newTab')
      expect(app?.actions).not.toContain('newFile')
      expect(controlApp(serverID, 'files', 'refresh')).toBeTruthy()
      expect(refresh).toHaveBeenCalledOnce()
      expect(controlApp(serverID, 'files', 'newTab')).toBeTruthy()
      for (const blocked of ['newFile', 'delete', 'stop', 'closeTab', 'constructor', '__proto__'])
        expect(controlApp(serverID, 'files', blocked)).toBe('')
      expect(run).toHaveBeenCalledOnce()
      appLock.state.locked = true
      expect(controlApp(serverID, 'files', 'newTab')).toBe('')
      expect(listApps(serverID)).toEqual([])
    } finally {
      appLock.state.locked = false
      off()
      wm.close(win.id)
      servers.activeId = previous
    }
  })
  it('requires an explicit review for changes independently of the selected thread', async () => {
    const respond = vi.fn(async () => {})
    const hub = new Chats({ ...backend, start: async () => 'one', send: async () => {}, respond })
    const c = hub.create(serverID, '', true, 'claude')
    await hub.ask(c, 'question')
    const input = {
      server: serverID,
      app: 'services',
      action: 'restart',
      target: 'demo.service',
      command: 'systemctl restart demo.service',
    }
    const request = { kind: 'request' as const, id: 'a', tool: 'app_action', session: 'one', input }
    hub.receive(request)
    expect(hub.reviews[0]).toMatchObject({ kind: 'change', command: input.command, chat: c })
    expect(respond).not.toHaveBeenCalled()
    hub.show('shop-web')
    hub.review('a', false)
    expect(respond).toHaveBeenCalledWith('a', '')
    hub.receive({ ...request, id: 'b' })
    hub.review('b', true)
    expect(respond).toHaveBeenCalledWith('b', 'approved')
    hub.receive({ ...request, id: 'c', input: { ...input, server: 'shop-web' } })
    expect(respond).toHaveBeenCalledWith('c', '')
    hub.receive({ ...request, id: 'd', input: { ...input, action: 'rm' } })
    expect(respond).toHaveBeenCalledWith('d', '')
    expect(hub.reviews).toHaveLength(0)
  })
})

it('keeps local diagnostics out of the remote tab and distinguishes direct output', async () => {
  const respond = vi.fn(async () => {})
  const link = vi.fn(async () => false)
  const hub = new Chats(
    { ...backend, start: async () => 'local', send: async () => {}, respond },
    link,
  )
  const c = hub.create(serverID, '', true, 'codex')
  await hub.ask(c, 'local run hostname')
  const request = {
    kind: 'request' as const,
    id: 'x',
    session: 'local',
    tool: 'run_local',
    input: { server: serverID, command: 'hostname' },
  }
  hub.receive({ ...request, direct: true })
  expect(hub.reviews[0]?.kind).toBe('local')
  const plain = hub.reviews[0]?.effect
  hub.review('x', true)
  expect(respond).toHaveBeenCalledWith('x', 'approved')
  hub.receive({ ...request, id: 'y' })
  expect(hub.reviews[0]?.effect).not.toBe(plain)
  hub.review('y', false)
  expect(respond).toHaveBeenLastCalledWith('y', '')
  expect(link).not.toHaveBeenCalled()
})

describe('interactive provider tabs', () => {
  it('starts without shell input, tracks authenticated tools and revokes on close', async () => {
    const api = {
      ...backend,
      native: vi.fn(async () => ({ session: 'native', pty: 'local-pty' })),
      stop: vi.fn(async () => {}),
      respond: vi.fn(async () => {}),
    }
    const hub = new Chats(api)
    const chat = hub.create(serverID, '', true, 'agy')
    const previous = servers.activeId
    servers.activeId = serverID
    const show = vi.fn()
    hub.openNative(chat)
    const win = wm.front('terminal', serverID)!
    try {
      const req = terminalRequests.take(win)[0]!
      expect(req.local).toBe(true)
      expect(req.input).toBeUndefined()
      expect(await req.program!.start(100, 40, show)).toBe('local-pty')
      hub.openNative(chat)
      expect(show).toHaveBeenCalledOnce()
      expect(api.native).toHaveBeenCalledOnce()
      expect(chat.native?.linked).toBe(false)
      hub.receive({ kind: 'linked', session: 'native' })
      expect(chat.native?.linked).toBe(true)
      hub.receive({
        kind: 'request',
        session: 'native',
        id: 'req',
        tool: 'list_apps',
        input: { server: serverID },
      })
      expect(api.respond).toHaveBeenCalledWith('req', expect.stringContaining('files'))
      hub.receive({ kind: 'unlinked', session: 'native' })
      expect(chat.native?.linked).toBe(false)
      req.program!.close()
      expect(api.stop).toHaveBeenCalledExactlyOnceWith('native')
      expect(chat.native).toBeNull()
      expect(chat.turns).toHaveLength(0)
    } finally {
      wm.close(win.id)
      servers.activeId = previous
    }
  })
  it.each(['linked', 'exit'] as const)('handles %s before the program reply', async (kind) => {
    const hub = new Chats({
      ...backend,
      native: async () => {
        hub.receive({ kind, session: 'early', failed: kind === 'exit' })
        hub.receive({ kind: 'unlinked', session: 'unrelated' })
        return { session: 'early', pty: 'pty' }
      },
    })
    const chat = hub.create(serverID, '', true, 'codex')
    const previous = servers.activeId
    servers.activeId = serverID
    hub.openNative(chat)
    const win = wm.front('terminal', serverID)!
    try {
      const req = terminalRequests.take(win)[0]!
      const start = req.program!.start(80, 24, () => {})
      if (kind === 'exit') {
        await expect(start).rejects.toThrow()
        expect(chat.native).toBeNull()
        expect(chat.nativeError).toBe(true)
      } else {
        await expect(start).resolves.toBe('pty')
        expect(chat.native?.linked).toBe(true)
        expect(chat.label).toContain('Codex')
        hub.stopNative(chat, true)
      }
    } finally {
      wm.close(win.id)
      servers.activeId = previous
    }
  })
  it('ends a late program without attaching it to another chat', async () => {
    const stop = vi.fn(async () => {})
    const hub = new Chats({
      ...backend,
      native: async () => ({ session: 'late', pty: 'pty' }),
      stop,
    })
    const chat = hub.create(serverID, '', true, 'codex')
    const previous = servers.activeId
    servers.activeId = serverID
    hub.openNative(chat)
    const win = wm.front('terminal', serverID)!
    try {
      const req = terminalRequests.take(win)[0]!
      const start = req.program!.start(80, 24, () => {})
      hub.stopNative(chat)
      await expect(start).rejects.toThrow()
      expect(stop).toHaveBeenCalledExactlyOnceWith('late')
      expect(chat.native).toBeNull()
    } finally {
      wm.close(win.id)
      servers.activeId = previous
    }
  })
})

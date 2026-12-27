import { describe, expect, it, vi } from 'vitest'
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

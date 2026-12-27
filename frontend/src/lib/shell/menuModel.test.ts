import { describe, expect, it } from 'vitest'

import { commandById } from '../keys/commands'
import { servers } from '../stores/servers.svelte'
import { snippets } from '../stores/snippets.svelte'
import { settings } from '../stores/settings.svelte'
import { ui } from '../stores/ui.svelte'
import { WIDGET_KINDS } from '../widgets/kinds'
import { wm } from '../wm/windowManager.svelte'
import { buildMenus } from './menuModel.svelte'

describe('buildMenus', () => {
  /** Items without a command the registry knows, but the Window menu's windows. */
  const withoutCommand = () =>
    buildMenus().flatMap((m) => {
      // The Window menu ends with its windows, or "no windows", after its last separator.
      const end = m.id === 'window' ? m.items.lastIndexOf(null) : m.items.length
      return m.items
        .slice(0, end)
        .flatMap((it) =>
          it && !(it.command && commandById(it.command)) ? [`${m.id}: ${it.label}`] : [],
        )
    })

  // Keys reach a menu item through its command (lib/keys), so one without a
  // command could never get a key.
  it('gives every menu item that is not a window entry a command known to the registry', () => {
    expect(withoutCommand()).toEqual([])
    // With a window focused: the app menu, and the window listed in Window.
    const win = wm.open('terminal', servers.activeId, {
      title: 'Terminal',
      size: { w: 400, h: 300 },
    })
    try {
      expect(buildMenus().map((m) => m.id)).toContain('app')
      expect(withoutCommand()).toEqual([])
    } finally {
      wm.close(win.id, { force: true })
    }
  })
})

describe('widgets in the View menu', () => {
  const view = () =>
    buildMenus()
      .find((m) => m.id === 'view')!
      .items.filter((it) => it !== null)

  it('has an edit switch and one add item per kind of widget', () => {
    settings.usePreset('beautiful')
    ui.widgetEdit = false
    const labels = view().map((it) => it.label)
    expect(labels).toContain('Chỉnh sửa widget')
    expect(labels.filter((l) => l.startsWith('Thêm widget')).length).toBe(WIDGET_KINDS.length)
  })

  it('says Done while editing', () => {
    settings.usePreset('beautiful')
    ui.widgetEdit = true
    expect(view().map((it) => it.label)).toContain('Xong chỉnh sửa widget')
    ui.widgetEdit = false
  })

  it('is disabled when widgets are off in the performance preset', () => {
    settings.usePreset('light')
    const items = view().filter((it) => /widget/i.test(it.label))
    expect(items.length).toBeGreaterThan(1)
    expect(items.every((it) => it.disabled)).toBe(true)
    settings.usePreset('beautiful')
  })
})

it('shows Commands only for a connected shell server with applicable saved commands', () => {
  const previous = snippets.list
  const id = servers.activeId
  const server = servers.active!
  const protocol = server.protocol
  const state = server.state
  const visible = () => buildMenus().some((menu) => menu.id === 'commands')
  try {
    snippets.list = []
    expect(visible()).toBe(false)
    const row = { id: 'one', name: 'Home', command: 'pwd', serverID: id }
    snippets.list = [row]
    expect(visible()).toBe(true)
    servers.activeId = servers.list[1]!.id
    expect(visible()).toBe(false)
    snippets.list = [{ ...row, serverID: '' }]
    expect(visible()).toBe(true)
    servers.activeId = ''
    expect(visible()).toBe(false)
    servers.activeId = id
    server.protocol = 'sftp'
    expect(visible()).toBe(false)
    server.protocol = 'rdp'
    expect(visible()).toBe(false)
    server.protocol = protocol
    server.state = 'disconnected'
    expect(visible()).toBe(false)
  } finally {
    snippets.list = previous
    servers.activeId = id
    server.protocol = protocol
    server.state = state
  }
})

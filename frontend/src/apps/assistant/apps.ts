import { apps, availableOn } from '../registry'
import type { AppDef } from '../types'
import { appMenus } from '../../lib/shell/menus.svelte'
import { servers } from '../../lib/stores/servers.svelte'
import { wm, type WindowState } from '../../lib/wm/windowManager.svelte'
import { openFilesAt, openFileInEditor, openLogs, openSelected } from '../../lib/wm/intents.svelte'
import { connected } from './targets'

// Menu actions which navigate, read, or open an existing Davish dialog.
// Operations that change a service/container are independently planned and
// approved on the Go side. Never dispatch by visible text or menu index.
const menuCommands = new Set([
  'files.newTab',
  'files.newFile',
  'files.newFolder',
  'docker.back',
  'disk.scan',
  'git.addFolder',
  'git.fetch',
  'git.pull',
  'terminal.insertSnippet',
  'terminal.saveSnippet',
])
const changes = ['start', 'stop', 'restart']
const layouts = ['minimize', 'zoom', 'snapLeft', 'snapRight']

function available(serverID: string) {
  const s = servers.list.find((s) => s.id === serverID)
  if (!s || !connected(serverID)) return []
  return availableOn(apps, s.platform, s.protocol).filter(
    (a) =>
      a.id !== 'assistant' &&
      ((a.id !== 'viewer' && a.id !== 'deploy') || wm.isOpen(a.id, serverID)),
  )
}

function actions(app: AppDef, win?: WindowState) {
  const result = app.id === 'services' || app.id === 'docker' ? [...changes] : []
  if (!win) return result
  result.push(...layouts)
  if (appMenus.refresh(win.id)) result.push('refresh')
  for (const item of appMenus.items(win.id)) {
    if (
      item &&
      !item.disabled &&
      item.command?.startsWith(app.id + '.') &&
      menuCommands.has(item.command)
    )
      result.push(item.command.slice(app.id.length + 1))
  }
  return result
}

// No window titles, file contents, menu labels containing server data, or
// names of other workspaces are included in the provider's response.
export function listApps(serverID: string) {
  return available(serverID).map((app) => {
    const win = wm.front(app.id, serverID)
    return { app: app.id, label: app.label, open: !!win, actions: actions(app, win) }
  })
}

export function requestedApp(serverID: string, text: string) {
  const name =
    /^(?:(?:请)?(?:帮我|给我)?(?:打开|显示|启动)(?:一下)?|(?:please )?(?:open|launch|show) (?:the )?)(.+?)[。.!！]?$/iu
      .exec(text.trim())?.[1]
      ?.trim()
      .toLowerCase()
  if (!name) return
  return available(serverID).find(
    (a) => a.id !== 'terminal' && (a.id === name || a.label.toLowerCase() === name),
  )
}

function select(app: AppDef, serverID: string, target: string) {
  // eslint-disable-next-line no-control-regex
  if (target.length > 1024 || /[\u0000-\u001f\u007f-\u009f]/.test(target)) return false
  const path = target.startsWith('/') && !target.split('/').includes('..')
  const identifier = /^[a-zA-Z0-9][a-zA-Z0-9_.:@-]{0,255}$/.test(target)
  switch (app.id) {
    case 'files':
    case 'editor':
      if (!path) return false
      if (app.id === 'files') openFilesAt(serverID, target)
      else openFileInEditor(serverID, target)
      break
    case 'logs':
      if (!identifier) return false
      if (target.startsWith('docker:') && target.length > 7)
        openLogs(serverID, { kind: 'docker', target: target.slice(7) })
      else if (target === 'journal' || target.endsWith('.service'))
        openLogs(serverID, { kind: 'journal', target: target === 'journal' ? '' : target })
      else return false
      break
    case 'disk':
    case 'keys':
    case 'services':
    case 'packages':
    case 'docker':
      if (app.id === 'disk' ? !path : !identifier) return false
      openSelected(app.id, serverID, target, { title: app.label, size: app.size })
      break
    default:
      return false
  }
  return wm.isOpen(app.id, serverID)
}

// Only accept app and action identifiers returned by this live workspace.
export function controlApp(serverID: string, id: string, action = '', target = ''): string {
  const app = available(serverID).find((a) => a.id === id)
  if (!app) return ''
  const win = wm.front(app.id, serverID)
  if (!action) {
    if (app.id === 'terminal') return ''
    const opened = target
      ? select(app, serverID, target)
      : !!wm.reveal(app.id, serverID, { title: app.label, size: app.size })
    if (!opened) return ''
    if (servers.activeId !== serverID) servers.select(serverID)
    return target ? 'Window opened. Requested the selection.' : 'Window opened.'
  }
  if (!win || target || changes.includes(action) || !actions(app, win).includes(action)) return ''
  if (servers.activeId !== serverID) servers.select(serverID)
  wm.focus(win.id)
  switch (action) {
    case 'minimize':
      wm.minimize(win.id)
      break
    case 'zoom':
      wm.toggleMaximize(win.id)
      break
    case 'snapLeft':
      wm.snap(win.id, 'left')
      break
    case 'snapRight':
      wm.snap(win.id, 'right')
      break
    case 'refresh':
      appMenus.refresh(win.id)?.()
      break
    default: {
      const item = appMenus
        .items(win.id)
        .find((x) => x?.command === app.id + '.' + action && !x.disabled)
      if (!item) return ''
      item.run()
      return 'Menu action requested. The user must finish any dialogs. Do not claim a change has been applied.'
    }
  }
  return 'Window action requested.'
}

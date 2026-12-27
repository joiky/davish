import { appLock } from '../../lib/stores/lock.svelte'
import { servers } from '../../lib/stores/servers.svelte'
import { terminalTabs, tabKey } from '../../lib/stores/terminalTabs.svelte'
import { focusTerminal, terminalRequests } from '../../lib/wm/intents.svelte'

// Only a whole UI request from the composer takes this shortcut. A pasted
// log, a question about a command or text from a model never does.
export function wantsTerminal(text: string) {
  if (
    /^(?:请)?(?:帮我|给我)?(?:打开|开|开启|新建|启动|显示)(?:一下)?(?:一个|个|1个)?(?:远程|ssh|davish)?终端(?:窗口|标签页)?[。.!！]?$/iu.test(
      text.trim().replaceAll(' ', ''),
    )
  )
    return true
  return /^(?:(?:please )?(?:open|show|launch) (?:(?:the|a) )?(?:(?:davish|remote|ssh) )?terminal(?: window)?|mở (?:cửa sổ )?terminal|abrir (?:el |o )?terminal|terminal öffnen|터미널 열기|ouvrir (?:le )?terminal|افتح الطرفية)[。.!！]?$/iu.test(
    text.trim(),
  )
}

export function connected(serverID: string) {
  return (
    !appLock.state.locked &&
    servers.list.some(
      (s) =>
        s.id === serverID &&
        s.state === 'connected' &&
        s.protocol !== 'rdp' &&
        s.protocol !== 'sftp',
    )
  )
}

// An existing binding is exact: a missing or replaced shell must fail, even
// if another session on the same server is available.
export function linkTerminal(
  serverID: string,
  tab: string,
  bind: (key: string) => boolean,
  focus = true,
): Promise<boolean> {
  if (!connected(serverID)) return Promise.resolve(false)
  if (focus && servers.activeId !== serverID) servers.select(serverID)
  const reveal = (key: string) => {
    if (!connected(serverID)) return false
    const target = terminalTabs.of(serverID).find((t) => tabKey(t) === key)
    if (!target || !bind(key)) return false
    if (focus) terminalTabs.reveal(target)
    return true
  }
  if (tab) return Promise.resolve(reveal(tab))
  const win = focusTerminal(serverID)
  if (!win) return Promise.resolve(false)
  return new Promise((resolve) => {
    let finished = false
    const timeout = setTimeout(() => {
      finished = true
      terminalRequests.list = terminalRequests.list.filter((r) => r.onReady !== onReady)
      resolve(false)
    }, 20000)
    function onReady(key: string) {
      if (finished) return
      finished = true
      clearTimeout(timeout)
      resolve(!!key && reveal(key))
    }
    terminalRequests.list.push({ serverID, windowId: win.id, onReady })
  })
}

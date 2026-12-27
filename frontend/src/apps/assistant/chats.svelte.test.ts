import { describe, expect, it, vi } from 'vitest'
import { terminalTabs, tabKey } from '../../lib/stores/terminalTabs.svelte'
import { backend } from './backend'
import { Chats } from './chats.svelte'
import { t } from '../../lib/i18n'
import { wantsTerminal } from './targets'
import { requestedTabs } from './taskGroup.svelte'

vi.mock('../../lib/shell/menuModel.svelte', () => ({ openApp: vi.fn() }))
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

describe('Davish terminal actions', () => {
  it('opens the Dock request locally and only confirms a successful link', async () => {
    const { api } = fixture()
    const link = vi.fn(async (_server: string, _tab: string, bind: (key: string) => boolean) =>
      bind('exact terminal'),
    )
    const hub = new Chats(api, link)
    const c = hub.create('srv', '', true, 'codex')
    await hub.ask(c, '打开终端')
    expect(hub.current('srv', 'exact terminal')).toBe(c)
    expect(c.turns[1]?.busy).toBe(false)
    expect(c.turns[1]?.parts[0]?.kind).toBe('text')
    expect(api.send).not.toHaveBeenCalled()
    link.mockResolvedValueOnce(false)
    await hub.ask(c, 'Please open a terminal.')
    expect(c.turns[3]?.error).toBeTruthy()
    await hub.ask(c, '这段日志中有“打开终端”，是什么意思？')
    expect(link).toHaveBeenCalledTimes(2)
    expect(api.send).toHaveBeenCalledTimes(1)
  })

  it('ties approval to one live tab and drops it on takeover or reconnect', async () => {
    const { api } = fixture()
    const respond = vi.fn(async () => {})
    const hub = new Chats({ ...api, respond })
    const serverID = 'dangth-vps'
    const tab = { windowId: 'win', tabId: 3, session: 'pty', label: 'shell' }
    const off = terminalTabs.add('win', { serverID, tabs: () => [tab], close: async () => {} })
    try {
      const c = hub.create(serverID, tabKey(tab), true, 'agy')
      await hub.ask(c, 'check pwd')
      const request = (id: string) =>
        hub.receive({
          session: 'session',
          kind: 'request',
          tool: 'run_terminal',
          id,
          input: { server: serverID, command: 'pwd' },
        })
      request('r1')
      await vi.waitFor(() => expect(hub.reviews).toHaveLength(1))
      expect(hub.reviews[0]?.command).toBe('pwd')
      expect(respond).not.toHaveBeenCalled()
      hub.review('r1', true)
      hub.review('r1', true)
      expect(respond).toHaveBeenCalledTimes(1)
      expect(respond).toHaveBeenLastCalledWith('r1', 'pty')
      request('r2')
      await vi.waitFor(() => expect(hub.reviews).toHaveLength(1))
      tab.session = 'replacement'
      hub.review('r2', true)
      expect(respond).toHaveBeenLastCalledWith('r2', '')
      tab.session = 'pty'
      request('r3')
      await vi.waitFor(() => expect(hub.reviews).toHaveLength(1))
      hub.stop(c)
      expect(respond).toHaveBeenLastCalledWith('r3', '')
      expect(hub.reviews).toHaveLength(0)
      request('r4')
      expect(respond).toHaveBeenLastCalledWith('r4', '')
    } finally {
      off()
    }
  })
})

describe('multiple terminal tasks', () => {
  it('runs each request on a fresh tab, including two on one server', async () => {
    const api = fixture().api
    let n = 0
    api.start.mockImplementation(async () => 'session' + ++n)
    let tabs = 0
    const hub = new Chats(api, async (server, tab, bind) => {
      expect(tab).toBe('')
      return bind(server + ++tabs)
    })
    const parent = hub.create('a', '', true, 'codex')
    const tasks = await hub.startTasks(
      [
        { serverID: 'a', prompt: 'one' },
        { serverID: 'a', prompt: 'two' },
        { serverID: 'b', prompt: 'three' },
      ],
      'codex',
    )
    expect(hub.current('a', '')).toBe(parent)
    expect(tasks.map((t) => t.chat.tab)).toEqual(['a1', 'a2', 'b3'])
    expect(api.send.mock.calls).toEqual([
      ['session1', 'one'],
      ['session2', 'two'],
      ['session3', 'three'],
    ])
    hub.cancelTask(tasks[0]!)
    expect(api.stop).toHaveBeenCalledExactlyOnceWith('session1')
    hub.receive({ session: 'session3', kind: 'text', text: 'third result' })
    hub.receive({ session: 'session3', kind: 'done' })
    expect(tasks.map((t) => t.status)).toEqual(['stopped', 'running', 'done'])
    expect(tasks.map((t) => t.result)).toEqual(['', '', 'third result'])
    await hub.ask(tasks[2]!.chat, 'follow-up')
    expect(tasks[2]?.result).toBe('third result')
    expect(tasks[2]?.busy).toBe(false)
  })
  it('counts only successfully attached shells and never starts a model for blank tasks', async () => {
    const { api } = fixture()
    let i = 0
    const hub = new Chats(api, async (_, __, bind) => ++i !== 2 && bind('tab' + i))
    const c = hub.create('one', '', true, 'agy')
    await hub.ask(c, '打开三个终端')
    expect(hub.groups[0]?.map((x) => x.status)).toEqual(['done', 'failed', 'done'])
    expect(c.turns[1]?.parts[0]).toMatchObject({
      kind: 'text',
      text: expect.stringContaining('2/3'),
    })
    expect(api.start).not.toHaveBeenCalled()
    await hub.ask(c, 'open two terminals')
    expect(hub.groups[0]).toHaveLength(2)
    expect(hub.groups[1]).toHaveLength(3)
  })
  it('does not send a late task cancelled while the PTY was starting', async () => {
    const { api } = fixture()
    const hub = new Chats(api, async (_, __, bind) => {
      await Promise.resolve()
      return bind('late')
    })
    const started = hub.startTasks([{ serverID: 's', prompt: 'question' }], 'claude')
    hub.cancelTask(hub.groups[0]![0]!)
    const [task] = await started
    expect(task?.status).toBe('stopped')
    expect(task?.chat.tab).toBe('')
    expect(api.send).not.toHaveBeenCalled()
  })
})

describe('localized terminal shortcuts', () => {
  const samples = {
    en: 'Open two terminals',
    zh: '打开两个终端',
    vi: 'Mở 2 Terminal',
    de: '2 Terminals öffnen',
    fr: 'Ouvrir 2 terminaux',
    es: 'Abrir 2 terminales',
    pt: 'Abrir 2 terminais',
    ko: '터미널 2개 열기',
    ar: 'افتح نافذتين للطرفية',
  }
  it.each(Object.entries(samples))('recognizes the examples for %s', async (lang, two) => {
    const { default: strings } = (await import(`../../lib/i18n/${lang}.ts`)) as {
      default: typeof t
    }
    expect(wantsTerminal(strings.assistant.openTerminal)).toBe(true)
    expect(strings.help.apps.assistant?.does).toContain(strings.assistant.openTerminal)
    expect(strings.help.apps.assistant?.does).toContain(two)
    expect(requestedTabs(two)).toBe(2)
  })
  it('accepts common phrasing without extracting requests from pasted text', () => {
    expect(wantsTerminal('请打开 SSH 终端')).toBe(true)
    expect(wantsTerminal('帮我开个终端')).toBe(true)
    expect(wantsTerminal('别打开终端')).toBe(false)
    expect(requestedTabs('打开\n两个终端')).toBe(0)
    expect(requestedTabs('打开九个终端')).toBe(0)
    expect(requestedTabs('do not open two terminals')).toBe(0)
  })
  it('displays a translated local shortcut and sends the fixed command only', async () => {
    const { hub, api } = fixture()
    const chat = hub.create('one', '', true, 'agy')
    await hub.ask(chat, t.assistant.localExample)
    expect(chat.turns[0]?.text).toBe(t.assistant.localExample)
    expect(api.send).toHaveBeenCalledExactlyOnceWith('session', 'local run hostname')
  })
})

it('shares saved options and switches context only on the next AI turn', async () => {
  const { hub, api } = fixture()
  const chat = hub.create('a', 'tab1', false, 'codex')
  const data = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
  })
  const options = { model: 'gpt-5.4', effort: 'high', fast: true, verbosity: 'low' }
  try {
    await hub.ask(chat, 'question')
    hub.configure('codex', options)
    expect(api.stop).not.toHaveBeenCalled()
    expect(new Chats(api).models.codex).toEqual(options)
    expect(hub.models.claude).not.toEqual(options)
    hub.receive({ session: 'session', kind: 'done' })
    await hub.ask(hub.show('a', 'tab1'), 'next')
    expect(api.stop).toHaveBeenCalledWith('session')
    expect(api.start).toHaveBeenLastCalledWith('codex', 'a', expect.any(String), options)
    hub.receive({ session: 'session', kind: 'done' })
    await hub.ask(chat, 'more')
    expect(api.start).toHaveBeenCalledTimes(2)
  } finally {
    vi.unstubAllGlobals()
  }
})

it('shares CLI catalogs between views, coalesces queries and allows refresh', async () => {
  const entry = { id: 'new-model', name: 'New', efforts: ['ultra'], fast: true, verbosity: false }
  const models = vi.fn(async () => [entry])
  const hub = new Chats({ ...backend, models })
  await Promise.all([hub.loadCatalog('codex'), hub.loadCatalog('codex')])
  await hub.loadCatalog('codex')
  expect(models).toHaveBeenCalledTimes(1)
  expect(hub.catalogs.get('codex')?.options).toEqual([entry])
  models.mockResolvedValueOnce([])
  await hub.loadCatalog('codex', true)
  expect(hub.catalogs.get('codex')?.options).toEqual([])
  await hub.loadCatalog('codex')
  expect(models).toHaveBeenCalledTimes(3)
})

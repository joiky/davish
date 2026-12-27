import { readModels, normalizeModel } from './models'
import type { ModelSettings, ModelOption } from '../../lib/api/assistant'
import { untrack } from 'svelte'
import { SvelteMap } from 'svelte/reactivity'
import { providers, type Provider } from '../../lib/api/assistant'
import type { AssistantEvent } from '../../lib/api/events'
import { t } from '../../lib/i18n'
import { appLock } from '../../lib/stores/lock.svelte'
import { load, save } from '../../lib/stores/persist'
import { servers } from '../../lib/stores/servers.svelte'
import { settings } from '../../lib/stores/settings.svelte'
import { tabKey, terminalTabs } from '../../lib/stores/terminalTabs.svelte'
import { openApp } from '../../lib/shell/menuModel.svelte'
import { connected, linkTerminal, wantsTerminal } from './targets'
import { Task, type TaskInput, batchLimit, requestedTabs } from './taskGroup.svelte'
import { controlApp, listApps, requestedApp } from './apps'
import { focusTerminal, terminalRequests } from '../../lib/wm/intents.svelte'
import { backend } from './backend'
import { Conversation } from './conversation.svelte'

export const choices = Object.keys(providers) as Provider[]

let next = 0

class NativeLink {
  linked = $state(false)
  session = $state('')
  reveal = () => {}
}

/** The global window and a terminal are views of a single thread. All
 * content stays in memory: a transcript can include private server data. */
export class Thread extends Conversation {
  readonly id = ++next
  readonly serverID: string
  tab = $state('')
  modelKey = ''
  provider = $state<Provider | null>(null)
  draft = $state('')
  native = $state<NativeLink | null>(null)
  nativeError = $state(false)
  name = $state('')
  archived = $state(false)
  provisional = $state(false)
  generation = 0

  constructor(serverID: string, tab: string, provider: Provider | null) {
    super()
    this.serverID = serverID
    this.tab = tab
    this.provider = provider
  }

  get label() {
    return (
      this.name.trim() ||
      this.turns[0]?.text.slice(0, 48) ||
      (this.native && this.provider
        ? providers[this.provider] + ' · ' + t.assistant.localTools
        : t.assistant.newChat)
    )
  }

  get target() {
    return this.tab ? terminalTabs.of(this.serverID).find((x) => tabKey(x) === this.tab) : undefined
  }
}

interface Review {
  id: string
  chat: Thread
  tab: string
  command: string
  kind: 'terminal' | 'change' | 'local'
  title: string
  effect: string
}

export class Chats {
  reviews = $state<Review[]>([])
  groups = $state<Task[][]>([])
  expanded = $state(true)
  private opening = new SvelteMap<Thread, Task[]>()
  private actions = new SvelteMap<string, Thread>()
  // The event channel can beat the binding's reply when a CLI starts or
  // exits immediately. Only keep status while a launch is outstanding.
  private launching = 0
  private earlyStatus = new SvelteMap<string, AssistantEvent>()
  threads = $state<Thread[]>([])
  selected = $state<Thread | null>(null)
  preferred = $state<Provider | null>(null)
  models = $state(readModels())
  catalogs = new SvelteMap<Provider, { path: string; loading: boolean; options: ModelOption[] }>()

  async loadCatalog(provider: Provider, refresh = false) {
    const path = provider === 'claude' ? settings.assistantCli : ''
    const previous = this.catalogs.get(provider)
    if (previous?.path === path && (previous.loading || (!refresh && previous.options.length)))
      return
    const request = {
      path,
      loading: true,
      options: previous?.path === path ? previous.options : [],
    }
    this.catalogs.set(provider, request)
    const options = await this.api.models(provider, path).catch(() => null)
    if (this.catalogs.get(provider) === request)
      this.catalogs.set(provider, { path, loading: false, options: options ?? [] })
  }

  configure(provider: Provider, value: ModelSettings) {
    this.models[provider] = normalizeModel(provider, value)
    save('aiModels', this.models)
  }

  noticeSeen = $state(load('aiNotice', false))

  constructor(
    private api = backend,
    private link = linkTerminal,
  ) {
    const p = load<Provider | null>('aiProvider', null)
    if (p && choices.includes(p)) this.preferred = p
  }

  current(serverID: string, tab: string) {
    return this.threads.find(
      (x) => !x.archived && !x.provisional && x.serverID === serverID && x.tab === tab,
    )
  }

  create(serverID: string, tab = '', select = true, provider = this.preferred) {
    const prev = this.current(serverID, tab)
    if (prev?.native || (prev?.busy && prev !== this.selected && select)) {
      if (select) this.selected = prev
      return prev
    }
    if (prev) {
      this.stop(prev)
      prev.archived = true
      if (!prev.turns.length && !prev.draft) this.threads = this.threads.filter((x) => x !== prev)
    }
    const thread = new Thread(serverID, tab, provider)
    this.threads = [thread, ...this.threads]
    if (select || (prev && this.selected === prev)) this.selected = thread
    return thread
  }

  show(serverID: string, tab = '') {
    this.selected = this.current(serverID, tab) ?? this.create(serverID, tab)
    return this.selected
  }

  choose(chat: Thread, provider: Provider | null) {
    if (chat.busy || chat.native || chat.archived) return
    if (chat.turns.length)
      chat = this.create(chat.serverID, chat.tab, this.selected === chat, provider)
    chat.provider = provider
    if (provider) {
      this.preferred = provider
      save('aiProvider', provider)
      for (const x of this.threads)
        if (!x.provider && !x.turns.length && !x.draft) x.provider = provider
    }
  }

  openNative(chat: Thread) {
    const provider = chat.provider
    if (!provider || chat.archived || chat.busy || !connected(chat.serverID)) return
    if (servers.activeId !== chat.serverID) servers.select(chat.serverID)
    if (chat.native) {
      chat.native.reveal()
      return
    }
    chat.nativeError = false
    const win = focusTerminal(chat.serverID)
    if (!win) {
      chat.nativeError = true
      return
    }
    const native = new NativeLink()
    chat.native = native
    terminalRequests.list.push({
      serverID: chat.serverID,
      windowId: win.id,
      local: true,
      program: {
        label: providers[provider] + ' · ' + t.terminal.localTab,
        start: async (cols, rows, reveal) => {
          if (chat.native !== native || !connected(chat.serverID)) throw new Error()
          try {
            this.launching++
            native.reveal = reveal
            const result = await this.api.native(
              provider,
              chat.serverID,
              settings.assistantCli,
              cols,
              rows,
              { ...this.models[provider] },
            )
            if (chat.native !== native || !connected(chat.serverID)) {
              await this.api.stop(result.session)
              throw new Error()
            }
            native.session = result.session
            const early = this.earlyStatus.get(result.session)
            if (early) {
              this.receive(early)
              if (early.kind === 'exit') throw new Error()
            }
            return result.pty
          } catch {
            if (chat.native === native) chat.nativeError = true
            throw new Error()
          } finally {
            if (--this.launching === 0) this.earlyStatus.clear()
          }
        },
        close: () => {
          if (chat.native === native) this.stopNative(chat)
        },
      },
    })
  }

  stopNative(chat: Thread, exited = false) {
    const native = chat.native
    if (!native) return
    chat.native = null
    for (const [id, owner] of this.actions) if (owner === chat) this.reply(id)
    if (native.session && !exited) void this.api.stop(native.session).catch(() => {})
  }

  startTasks(inputs: TaskInput[], provider: Provider, parent?: Thread) {
    if (!inputs.length || inputs.length > batchLimit) return Promise.resolve([])
    const group = inputs.map(({ serverID, prompt }) => {
      const thread = new Thread(serverID, '', provider)
      thread.provisional = true
      this.threads.unshift(thread)
      return new Task(thread, prompt.trim())
    })
    this.groups.unshift(group)
    this.expanded = true
    if (parent) this.opening.set(parent, group)
    const started = Promise.all(group.map((task) => this.startTask(task)))
    openApp('assistant')
    return started.then(() => {
      if (parent) this.opening.delete(parent)
      return group
    })
  }

  private async startTask(task: Task) {
    const chat = task.chat
    const ok = await this.openTerminal(chat, chat.generation, undefined, false).catch(() => false)
    task.starting = false
    chat.provisional = false
    if (!ok || task.cancelled || chat.archived) {
      task.failed = !task.cancelled
      if (!chat.tab) {
        chat.archived = true
        this.threads = this.threads.filter((x) => x !== chat)
      }
      return
    }
    if (task.prompt && !wantsTerminal(task.prompt)) {
      const sent = this.ask(chat, task.prompt, true)
      task.turn = chat.turns.at(-1)
      await sent
    }
  }

  cancelTask(task: Task) {
    if (!task.busy) return
    task.cancelled = true
    this.stop(task.chat)
  }

  async ask(chat: Thread, text: string, fromTask = false) {
    text = text.trim()
    if (!text || !chat.provider || chat.busy || chat.native || chat.archived) return
    const generation = ++chat.generation
    chat.draft = ''
    chat.ask(text)
    try {
      const count = fromTask ? 0 : requestedTabs(text)
      if (count > 1) {
        const tasks = await this.startTasks(
          Array.from({ length: count }, () => ({ serverID: chat.serverID, prompt: '' })),
          chat.provider,
          chat,
        )
        if (chat.generation !== generation) return
        const opened = tasks.filter((t) => t.chat.tab).length
        const answer = chat.turns.at(-1)
        if (!answer || !opened) {
          chat.fail(t.assistant.linkFailed)
          return
        }
        answer.parts.push({
          kind: 'text',
          text: t.assistant.tasks + ' · ' + t.servers.run.state.done + ' ' + opened + '/' + count,
        })
        answer.busy = false
        return
      }
      if (wantsTerminal(text)) {
        const ok = await this.openTerminal(chat, generation)
        if (chat.generation !== generation) return
        const answer = chat.turns.at(-1)
        if (!ok || !answer) {
          chat.fail(t.assistant.linkFailed)
          return
        }
        answer.parts.push({ kind: 'text', text: t.assistant.opened })
        answer.busy = false
        return
      }
      const app = requestedApp(chat.serverID, text)
      if (app) {
        const answer = chat.turns.at(-1)
        if (!answer || !controlApp(chat.serverID, app.id)) {
          chat.fail(t.assistant.unavailable)
          return
        }
        answer.parts.push({ kind: 'text', text: t.assistant.openedApp + ' · ' + app.label })
        answer.busy = false
        return
      }
      const model = { ...this.models[chat.provider] }
      const key = JSON.stringify(model)
      // A running CLI owns its context. Rotate only between turns.
      if (chat.session && !chat.ended && chat.modelKey !== key) {
        const old = chat.session
        chat.session = null
        void this.api.stop(old).catch(() => {})
      }
      if (!chat.session || chat.ended) {
        const session = await this.api.start(
          chat.provider,
          chat.serverID,
          settings.assistantCli,
          model,
        )
        if (chat.generation !== generation) {
          await this.api.stop(session)
          return
        }
        chat.modelKey = key
        chat.session = session
        chat.ended = false
      }
      await this.api.send(
        chat.session,
        text === t.assistant.localExample ? 'local run hostname' : text,
      )
    } catch {
      if (chat.generation === generation) chat.fail(t.assistant.failed)
    }
  }

  private openTerminal(chat: Thread, generation: number, request?: string, focus = true) {
    return this.link(
      chat.serverID,
      chat.tab,
      (key) => {
        if (
          chat.generation !== generation ||
          chat.archived ||
          (request && this.actions.get(request) !== chat)
        )
          return false
        const prev = this.current(chat.serverID, key)
        if (prev && prev !== chat) {
          if (prev.native || prev.session || prev.turns.length || prev.draft || prev.name)
            return false
          this.threads = this.threads.filter((x) => x !== prev)
          if (this.selected === prev) this.selected = chat
        }
        chat.provisional = false
        chat.tab = key
        return true
      },
      focus,
    )
  }

  private clear(id: string) {
    this.actions.delete(id)
    this.reviews = this.reviews.filter((r) => r.id !== id)
  }

  private reply(id: string, result = '') {
    this.clear(id)
    void this.api.respond(id, result).catch(() => {})
  }

  private async request(chat: Thread, event: AssistantEvent) {
    const { id, tool, input } = event
    if (!id || this.actions.has(id)) return
    if (
      chat.archived ||
      !(chat.native ? chat.native.session === event.session : chat.busy) ||
      input?.server !== chat.serverID ||
      !connected(chat.serverID)
    ) {
      this.reply(id)
      return
    }
    this.actions.set(id, chat)
    const app = typeof input.app === 'string' ? input.app : ''
    const target = typeof input.target === 'string' ? input.target : ''
    const action = typeof input.action === 'string' ? input.action : ''
    if (tool === 'run_local' && typeof input.command === 'string' && input.command) {
      this.reviews.push({
        id,
        chat,
        tab: chat.tab,
        kind: 'local',
        command: input.command,
        title: t.assistant.review,
        effect:
          t.assistant.localEffect +
          ' ' +
          (event.direct ? t.assistant.directEffect : t.assistant.shareEffect),
      })
      this.selected = chat
      openApp('assistant')
      return
    }
    if (tool === 'list_apps') {
      this.reply(id, JSON.stringify(listApps(chat.serverID)))
      return
    }
    const openShell =
      tool === 'open_terminal' || (tool === 'open_app' && app === 'terminal' && !target)
    if (!openShell && (tool === 'open_app' || tool === 'app_action')) {
      if (tool === 'app_action' && input.command) {
        if (
          (app !== 'services' && app !== 'docker') ||
          (action !== 'start' && action !== 'stop' && action !== 'restart') ||
          !target ||
          !listApps(chat.serverID).some((x) => x.app === app && x.actions.includes(action)) ||
          typeof input.command !== 'string'
        ) {
          this.reply(id)
          return
        }
        this.reviews.push({
          id,
          chat,
          tab: chat.tab,
          kind: 'change',
          command: input.command,
          title: t.apps[app] + ' · ' + t[app].actions[action] + ' ' + target,
          effect: action === 'start' ? t.assistant.startEffect : t[app].confirmBody[action],
        })
        this.selected = chat
        openApp('assistant')
        return
      }
      try {
        this.reply(id, controlApp(chat.serverID, app, action, target))
      } catch {
        this.reply(id)
      }
      return
    }
    if (
      !openShell &&
      (tool !== 'run_terminal' || typeof input.command !== 'string' || !input.command)
    ) {
      this.reply(id)
      return
    }
    const ok = await this.openTerminal(chat, chat.generation, id).catch(() => false)
    if (this.actions.get(id) !== chat) return
    if (!ok || !chat.target || !connected(chat.serverID)) {
      this.reply(id)
      return
    }
    if (openShell) {
      this.reply(id, 'opened')
      return
    }
    this.reviews.push({
      id,
      chat,
      tab: chat.tab,
      command: String(input.command),
      kind: 'terminal',
      title: t.assistant.review,
      effect: event.direct ? t.assistant.idle + ' ' + t.assistant.directEffect : t.assistant.effect,
    })
    this.selected = chat
    openApp('assistant')
  }

  review(id: string, approved: boolean) {
    const review = this.reviews[0]
    if (!review || review.id !== id) return
    const { chat, tab } = review
    const valid =
      approved &&
      this.actions.get(id) === chat &&
      chat.tab === tab &&
      (chat.busy || !!chat.native?.session) &&
      connected(chat.serverID)
    this.reply(id, valid ? (review.kind !== 'terminal' ? 'approved' : chat.target?.session) : '')
  }

  stop(chat: Thread) {
    this.stopNative(chat)
    for (const task of this.opening.get(chat) ?? []) this.cancelTask(task)
    this.opening.delete(chat)
    for (const [id, owner] of this.actions) if (owner === chat) this.reply(id)
    chat.generation++
    chat.stop()
    const id = chat.session
    chat.session = null
    if (id && !chat.ended) void this.api.stop(id).catch(() => {})
    chat.ended = true
  }

  receive(event: AssistantEvent) {
    const native = event.session
      ? this.threads.find((x) => x.native?.session === event.session)
      : undefined
    if (native?.native && (event.kind === 'linked' || event.kind === 'unlinked')) {
      native.native.linked = event.kind === 'linked'
      return
    }
    if (native && event.kind === 'exit') {
      native.nativeError = !!event.failed
      this.stopNative(native, true)
      return
    }
    const chat = native ?? this.threads.find((x) => x.session === event.session)
    if (!chat && this.launching && ['linked', 'unlinked', 'exit'].includes(event.kind)) {
      if (this.earlyStatus.get(event.session)?.kind !== 'exit')
        this.earlyStatus.set(event.session, event)
      return
    }
    if (event.kind === 'resolved' && event.id) {
      this.clear(event.id)
      return
    }
    if (event.kind === 'request') {
      if (chat) void this.request(chat, event)
      else if (event.id) this.reply(event.id)
      return
    }
    if (chat && !chat.native && ['done', 'exit', 'error'].includes(event.kind)) {
      for (const [id, owner] of this.actions) if (owner === chat) this.reply(id)
    }
    if (chat)
      chat.apply(
        event.failed && !event.text
          ? { ...event, text: event.direct ? t.assistant.declined : t.assistant.failed }
          : event,
      )
  }
}

export const chats = new Chats()

// The process belongs to its thread. Closing either view must not lose
// events. A detached PTY can never inherit the previous shell's thread.
$effect.root(() => {
  const off = backend.onEvent((e) => chats.receive(e))
  $effect(() => {
    for (const chat of chats.threads) {
      if (chat.archived) continue
      const detached = chat.tab && !chat.target
      const connected = servers.list.some((s) => s.id === chat.serverID && s.state === 'connected')
      if (detached || appLock.state.locked || !connected) {
        untrack(() => {
          if (chat.session || chat.native || chat.busy) chats.stop(chat)
          if (detached) chat.archived = true
        })
      }
    }
  })
  return off
})

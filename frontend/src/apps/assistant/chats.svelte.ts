import { untrack } from 'svelte'
import { providers, type Provider } from '../../lib/api/assistant'
import type { AssistantEvent } from '../../lib/api/events'
import { t } from '../../lib/i18n'
import { appLock } from '../../lib/stores/lock.svelte'
import { load, save } from '../../lib/stores/persist'
import { servers } from '../../lib/stores/servers.svelte'
import { settings } from '../../lib/stores/settings.svelte'
import { tabKey, terminalTabs } from '../../lib/stores/terminalTabs.svelte'
import { backend } from './backend'
import { Conversation } from './conversation.svelte'

export const choices = Object.keys(providers) as Provider[]

let next = 0

/** The global window and a terminal are views of a single thread. All
 * content stays in memory: a transcript can include private server data. */
export class Thread extends Conversation {
  readonly id = ++next
  readonly serverID: string
  tab = $state('')
  provider = $state<Provider | null>(null)
  draft = $state('')
  name = $state('')
  archived = $state(false)
  generation = 0

  constructor(serverID: string, tab: string, provider: Provider | null) {
    super()
    this.serverID = serverID
    this.tab = tab
    this.provider = provider
  }

  get label() {
    return this.name.trim() || this.turns[0]?.text.slice(0, 48) || t.assistant.newChat
  }

  get target() {
    return this.tab ? terminalTabs.of(this.serverID).find((x) => tabKey(x) === this.tab) : undefined
  }
}

export class Chats {
  threads = $state<Thread[]>([])
  selected = $state<Thread | null>(null)
  preferred = $state<Provider | null>(null)
  noticeSeen = $state(load('aiNotice', false))

  constructor(private api = backend) {
    const p = load<Provider | null>('aiProvider', null)
    if (p && choices.includes(p)) this.preferred = p
  }

  current(serverID: string, tab: string) {
    return this.threads.find((x) => !x.archived && x.serverID === serverID && x.tab === tab)
  }

  create(serverID: string, tab = '', select = true, provider = this.preferred) {
    const prev = this.current(serverID, tab)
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
    if (chat.busy || chat.archived) return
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

  async ask(chat: Thread, text: string) {
    text = text.trim()
    if (!text || !chat.provider || chat.busy || chat.archived) return
    const generation = ++chat.generation
    chat.draft = ''
    chat.ask(text)
    try {
      if (!chat.session || chat.ended) {
        const session = await this.api.start(chat.provider, chat.serverID, settings.assistantCli)
        if (chat.generation !== generation) {
          await this.api.stop(session)
          return
        }
        chat.session = session
        chat.ended = false
      }
      await this.api.send(chat.session, text)
    } catch {
      if (chat.generation === generation) chat.fail(t.assistant.failed)
    }
  }

  stop(chat: Thread) {
    chat.generation++
    chat.stop()
    const id = chat.session
    chat.session = null
    if (id && !chat.ended) void this.api.stop(id).catch(() => {})
    chat.ended = true
  }

  receive(event: AssistantEvent) {
    const chat = this.threads.find((x) => x.session === event.session)
    if (chat)
      chat.apply(event.failed && !event.text ? { ...event, text: t.assistant.failed } : event)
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
          if (chat.session || chat.busy) chats.stop(chat)
          if (detached) chat.archived = true
        })
      }
    }
  })
  return off
})

<script lang="ts">
  import { tick, untrack } from 'svelte'

  import { save } from '../../lib/stores/persist'
  import { providers, type Provider, type AssistantInfo } from '../../lib/api/assistant'
  import { copyText } from '../../lib/api/clipboard'
  import { terminalTabs, tabKey } from '../../lib/stores/terminalTabs.svelte'
  import { chats, choices, type Thread } from './chats.svelte'
  import { isAvailable, getApp } from '../registry'
  import { hasRuntime } from '../../lib/api/runtime'
  import { t } from '../../lib/i18n'
  import { openApp } from '../../lib/shell/menuModel.svelte'
  import { servers } from '../../lib/stores/servers.svelte'
  import { settings } from '../../lib/stores/settings.svelte'
  import Dialog from '../../lib/ui/Dialog.svelte'
  import Empty from '../../lib/ui/Empty.svelte'
  import Icon from '../../lib/ui/Icon.svelte'
  import { openLocalLogin, openTerminalAt } from '../../lib/wm/intents.svelte'
  import TitleBar from '../../lib/wm/TitleBar.svelte'
  import MarkdownView from '../files/MarkdownView.svelte'
  import type { AppProps } from '../types'
  import ModelPicker from './ModelPicker.svelte'
  import Tasks from './Tasks.svelte'
  import { backend } from './backend'
  import { oneLine, type Part } from './conversation.svelte'

  let { win, tab = '' }: AppProps & { tab?: string } = $props()
  let launching = $state<Thread | null>(null)
  const embedded = $derived(!!tab)
  const a = t.assistant
  const initial = untrack(() =>
    tab
      ? (chats.current(win.serverID, tab) ?? chats.create(win.serverID, tab, false))
      : (chats.selected ?? chats.show(win.serverID)),
  )
  const chat = $derived(
    tab ? (chats.current(win.serverID, tab) ?? initial) : (chats.selected ?? initial),
  )
  const review = $derived(chats.reviews[0])
  const provider = $derived(chat.provider)
  const server = $derived(servers.list.find((s) => s.id === chat.serverID))
  const connected = $derived(!chat.archived && (!hasRuntime || server?.state === 'connected'))
  const targets = $derived(
    servers.list.filter(
      (s) => s.state === 'connected' && isAvailable(getApp('assistant'), s.platform, s.protocol),
    ),
  )
  let info = $state<AssistantInfo | null>(null)
  let cliPath = $state(untrack(() => settings.assistantCli))
  let revision = 0
  let list = $state<HTMLElement>()
  let copied = $state<string | null>(null)
  let renaming = $state(false)

  function reveal() {
    const target = chat.target
    if (!target) return
    if (servers.activeId !== chat.serverID) servers.select(chat.serverID)
    terminalTabs.reveal(target)
  }

  function quote() {
    const target = chat.target
    if (!target) return
    const text = terminalTabs.selection(target)
    if (text)
      chat.draft +=
        (chat.draft ? '\n' : '') +
        text
          .split('\n')
          .map((line) => '> ' + line)
          .join('\n') +
        '\n'
  }

  async function find() {
    const id = ++revision
    info = null
    if (!provider) return
    const result = await backend
      .find(provider, settings.assistantCli)
      .catch((): AssistantInfo => ({ path: '', version: '', problem: 'broken' }))
    if (id === revision) info = result
  }
  $effect(() => {
    void provider
    untrack(() => void find())
  })
  function choose(value: Provider | null) {
    chats.choose(chat, value)
  }
  function savePath() {
    if (provider === 'claude') settings.set('assistantCli', cliPath.trim())
    void find()
  }

  // Follow the answer as it grows.
  $effect(() => {
    const last = chat.turns.at(-1)
    void last?.parts.length
    void chat.turns.length
    void tick().then(() => list?.scrollTo({ top: list.scrollHeight }))
  })

  function ask(text: string) {
    if (connected) void chats.ask(chat, text)
  }
  function stop() {
    chats.stop(chat)
  }
  function newChat() {
    chats.create(chat.serverID, chat.target ? chat.tab : '', !embedded)
    renaming = false
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault()
      ask(chat.draft)
    }
  }

  async function copy(text: string) {
    if (await copyText(text)) {
      copied = text
      setTimeout(() => {
        if (copied === text) copied = null
      }, 1500)
    }
  }

  const toolLabel = (p: Extract<Part, { kind: 'tool' }>) =>
    p.tool === 'run_local'
      ? t.terminal.localTab
      : p.tool === 'run_terminal'
        ? t.apps.terminal
        : ((a.tools as Record<string, string>)[p.tool] ?? a.toolOther(p.tool))

  /** The arguments worth showing beside a tool: not the server, which is this one. */
  const toolArgs = (input: Record<string, unknown>) =>
    Object.entries(input)
      .filter(([k]) => k !== 'server')
      .map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`)
      .join(', ')
</script>

{#if !embedded}
  {#if review}
    {@const target = review.chat.target}
    {@const host = servers.list.find((s) => s.id === review.chat.serverID)}
    {#key review.id}
      <Dialog open title={review.title} onclose={() => chats.review(review.id, false)}>
        <strong
          >{#if review.kind === 'local'}{t.terminal.localTab}{:else}{host?.name} · {host?.user}@{host?.host}:{host?.port}{#if review.kind === 'terminal'}
              · {t.apps.terminal} #{target?.tabId} · {target?.label}{/if}{/if}</strong
        >
        <p>{review.effect}</p>
        <pre class="review-command selectable">{review.command}</pre>
        {#snippet footer()}
          <button class="btn" onclick={() => chats.review(review.id, false)}
            >{t.common.cancel}</button
          >
          <button
            class="btn btn-primary"
            disabled={review.kind === 'terminal' && !target?.session}
            onclick={() => chats.review(review.id, true)}>{a.approve}</button
          >
        {/snippet}
      </Dialog>
    {/key}
  {/if}
  <TitleBar>
    <span class="title">{server ? a.about(server.name) : win.title}</span>
    <button
      class="tool"
      aria-label={a.newChat}
      title={a.newChat}
      disabled={chat.busy || !!chat.native}
      onclick={newChat}
    >
      <Icon name="plus" size={15} strokeWidth={2.2} />
    </button>
  </TitleBar>
{:else}
  <div class="linkbar">
    <button
      class="btn btn-sm"
      onclick={() => {
        chats.selected = chat
        openApp('assistant')
      }}
    >
      <Icon name="maximize" size={12} />{chats.selected === chat ? a.linked : t.apps.assistant}
    </button>
    <button
      class="btn btn-sm"
      disabled={chat.busy || !!chat.native}
      title={a.newChat}
      aria-label={a.newChat}
      onclick={newChat}><Icon name="plus" size={12} /></button
    >
  </div>
{/if}

{#if launching?.provider}
  {@const current = launching}
  {@const target = servers.list.find((s) => s.id === current.serverID)}
  <Dialog
    open
    title={a.localTools + ' · ' + providers[launching.provider]}
    onclose={() => (launching = null)}
  >
    <strong>{target?.name} · {target?.user}@{target?.host}:{target?.port}</strong>
    <p>{a.localToolsHint}</p>
    {#snippet footer()}
      <button class="btn" onclick={() => (launching = null)}>{t.common.cancel}</button>
      <button
        class="btn btn-primary"
        disabled={current !== chat || !connected || chat.busy || !!chat.native}
        onclick={() => {
          // The template's current binding follows launching reactively.
          chats.openNative(current)
          launching = null
        }}>{a.localTools}</button
      >
    {/snippet}
  </Dialog>
{/if}

{#snippet codeBlock(text: string)}
  {@const line = oneLine(text)}
  <div class="code">
    <pre>{text}</pre>
    <div class="code-tools">
      <button class="btn btn-sm" onclick={() => void copy(text)}>
        <Icon name={copied === text ? 'check' : 'copy'} size={12} />
        {copied === text ? a.copied : a.copy}
      </button>
      {#if line}
        <button
          class="btn btn-sm"
          disabled={!connected}
          onclick={() => {
            if (servers.activeId !== chat.serverID) servers.select(chat.serverID)
            openTerminalAt(chat.serverID, undefined, line)
          }}
        >
          <Icon name="terminal" size={12} />
          {t.common.runInTerminal}
        </button>
      {/if}
    </div>
  </div>
{/snippet}

<div class="body">
  {#if !embedded}
    <div class="routing">
      <select
        class="input"
        aria-label={a.target}
        value={chat.serverID}
        onchange={(e) => chats.show(e.currentTarget.value)}
      >
        {#if !targets.some((s) => s.id === chat.serverID)}
          <option value={chat.serverID} disabled>{server?.name ?? chat.serverID}</option>
        {/if}
        {#each targets as s (s.id)}
          <option value={s.id}>{s.name}</option>
        {/each}
      </select>
      <select
        class="input"
        aria-label={t.apps.terminal}
        value={chat.tab}
        onchange={(e) => chats.show(chat.serverID, e.currentTarget.value)}
      >
        <option value="">{a.serverOnly}</option>
        {#each terminalTabs.of(chat.serverID) as tb, i (tabKey(tb))}
          <option value={tabKey(tb)}>{i + 1} · {tb.label}</option>
        {/each}
      </select>
      {#if chat.target}
        <button
          class="btn btn-sm"
          title={t.apps.terminal}
          aria-label={t.apps.terminal}
          onclick={reveal}><Icon name="terminal" size={13} /></button
        >
      {/if}
      {#if renaming}
        <input
          class="input"
          aria-label={a.rename}
          maxlength="70"
          bind:value={chat.name}
          onkeydown={(e) => {
            if (e.key === 'Enter' || e.key === 'Escape') renaming = false
          }}
        />
      {:else}
        <select
          class="input"
          aria-label={a.history}
          value={chat.id}
          onchange={(e) => {
            const found = chats.threads.find((x) => x.id === Number(e.currentTarget.value))
            if (found) chats.selected = found
          }}
        >
          {#each chats.threads.filter((x) => x === chat || x.native || x.turns.length || x.name || x.draft) as c (c.id)}
            <option value={c.id}
              >{servers.list.find((x) => x.id === c.serverID)?.name ?? c.serverID} · {c.label}</option
            >
          {/each}
        </select>
      {/if}
      <button
        class="btn btn-sm"
        aria-label={a.rename}
        title={a.rename}
        onclick={() => (renaming = !renaming)}
        ><Icon name={renaming ? 'check' : 'rename'} size={12} /></button
      >
    </div>
    {#if provider && !info?.problem}
      <Tasks {chat} {targets} {provider} />
    {/if}
  {/if}
  {#if provider}
    <div class="provider">
      <button
        class="btn btn-sm"
        disabled={chat.busy || chat.archived || !!chat.native}
        onclick={() => choose(null)}
      >
        <Icon name="zap" size={13} />{providers[provider]}<Icon name="chevronDown" size={12} />
      </button>
      {#key provider}
        <ModelPicker {provider} version={info?.version ?? ''} />
      {/key}
      {#if hasRuntime && info && !info.problem && !chat.native}
        <button
          class="btn btn-sm"
          disabled={!connected || chat.busy}
          onclick={() => (launching = chat)}
        >
          <Icon name="terminal" size={13} />{a.localTools}
        </button>
      {/if}
      {#if info?.login && !info.problem && !chat.native}
        <button
          class="plain"
          title={info.login}
          onclick={() => openLocalLogin(servers.activeId, info?.login ?? '')}>{a.signIn}</button
        >
      {/if}
    </div>
  {/if}
  {#if !provider}
    <div class="choose">
      <Icon name="zap" size={26} />
      <strong>{a.choose}</strong>
      {#each choices as key (key)}
        <button onclick={() => choose(key)}>
          <span>{providers[key]}</span>
          <Icon name="chevronRight" size={14} />
        </button>
      {/each}
      <p>{a.localLogin}</p>
    </div>
  {:else if info === null}
    <Empty icon="zap" title={a.looking} />
  {:else if info.problem}
    <div class="setup">
      <Empty
        icon="warning"
        title={info.problem === 'signedOut' ? a.signIn : a.failed}
        hint={info.problem === 'signedOut' ? a.localLogin : a.setup}
      />
      {#if info.login}
        <code>{info.login}</code>
        <button class="btn" onclick={() => openLocalLogin(servers.activeId, info?.login ?? '')}
          >{a.signIn}</button
        >
      {/if}
      {#if provider === 'claude'}
        <label class="path">
          <span>{a.pathLabel}</span>
          <input
            class="input"
            bind:value={cliPath}
            placeholder="/usr/local/bin/claude"
            spellcheck="false"
            autocomplete="off"
          />
          <small>{a.pathHint}</small>
        </label>
      {/if}
      <button class="btn btn-primary" onclick={savePath}>{t.install.check}</button>
    </div>
  {:else}
    {#if !chats.noticeSeen}
      <div class="notice" role="note">
        <div>
          <strong>{a.noticeTitle}</strong>
          <p>{a.noticeBody}</p>
        </div>
        <button
          class="btn btn-sm"
          onclick={() => {
            chats.noticeSeen = true
            save('aiNotice', true)
          }}>{a.noticeOk}</button
        >
      </div>
    {/if}

    <div class="list" bind:this={list} aria-live="polite">
      {#if chat.turns.length === 0}
        <div class="start">
          <Empty
            icon="zap"
            title={a.emptyTitle(server?.name ?? win.title)}
            hint={connected ? a.emptyHint : a.notConnected}
          />
          {#if connected && !chat.native}
            <div class="suggestions">
              <button class="chip" onclick={() => ask(a.openTerminal)}>{a.openTerminal}</button>
              {#if hasRuntime}
                <button class="chip" onclick={() => ask(a.localExample)}>{a.localExample}</button>
              {/if}
              {#each a.suggestions as s (s)}
                <button class="chip" onclick={() => void ask(s)}>{s}</button>
              {/each}
            </div>
          {/if}
        </div>
      {/if}
      {#each chat.turns as turn, i (i)}
        {#if turn.role === 'user'}
          <div class="turn user"><div class="bubble selectable">{turn.text}</div></div>
        {:else}
          <div class="turn assistant">
            {#each turn.parts as p, j (j)}
              {#if p.kind === 'tool'}
                <details class="step" open={p.direct} class:failed={p.failed}>
                  <summary>
                    <span class="dot" class:busy={!p.done}></span>
                    <span class="what">{toolLabel(p)}</span>
                    {#if toolArgs(p.input)}<span class="args">{toolArgs(p.input)}</span>{/if}
                    <span class="state">
                      {!p.done ? a.toolRunning : p.failed ? a.toolFailed : ''}
                    </span>
                  </summary>
                  {#if p.result}<pre class="result selectable">{p.result}</pre>{/if}
                </details>
              {:else}
                <div class="answer selectable">
                  <MarkdownView text={p.text} code={codeBlock} />
                </div>
              {/if}
            {/each}
            {#if turn.busy && !turn.parts.some((p) => p.kind === 'text')}
              <p class="muted">{a.looking}</p>
            {/if}
            {#if turn.error}
              <p class="error selectable" role="alert">{turn.error}</p>
            {:else if turn.stopped}
              <p class="muted">{a.stopped}</p>
            {/if}
            {#if !turn.busy && turn.parts.some((p) => p.kind === 'tool' && p.tool !== 'run_local')}
              <button
                class="plain"
                onclick={() => {
                  if (servers.activeId !== chat.serverID) servers.select(chat.serverID)
                  openApp('audit')
                }}>{a.commandLog}</button
              >
            {/if}
          </div>
        {/if}
      {/each}
      {#if chat.ended && !chat.busy && !chat.archived && !chat.native}
        <p class="muted ended">{a.ended}</p>
      {/if}
    </div>

    {#if chat.nativeError}<p class="error" role="alert">{a.failed}</p>{/if}
    <div class="composer">
      {#if chat.native}
        <button
          class="btn btn-primary"
          disabled={!chat.native.session}
          onclick={() => chats.openNative(chat)}
        >
          <Icon name="terminal" size={13} />{chat.native.session ? a.showTools : a.looking}
        </button>
        <button class="btn" onclick={() => chats.stopNative(chat)}>{a.endTools}</button>
      {:else}
        {#if chat.target && !chat.archived}
          <button class="btn btn-sm" title={a.quote} aria-label={a.quote} onclick={quote}
            ><Icon name="copy" size={12} /></button
          >
        {/if}
        <textarea
          class="input"
          rows="2"
          placeholder={a.placeholder}
          aria-label={a.placeholder}
          bind:value={chat.draft}
          {onkeydown}
          disabled={!connected}></textarea>
        {#if chat.busy}
          <button class="btn" onclick={stop}>
            <Icon name="stop" size={13} />
            {chat.target ? a.takeOver : a.stop}
          </button>
        {:else}
          <button
            class="btn btn-primary"
            disabled={!chat.draft.trim() || !connected}
            onclick={() => ask(chat.draft)}>{a.send}</button
          >
        {/if}
      {/if}
    </div>
    <p class="using">
      {a.using(info.version)}{#if chat.native}
        · davish_link · {chat.native.linked
          ? t.servers.status.connected
          : t.servers.status.disconnected}{/if}
    </p>
  {/if}
</div>

<style>
  .review-command {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    background: var(--fill-soft);
    padding: 10px;
    border-radius: 6px;
  }
  .routing,
  .linkbar {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
    padding: 8px 10px;
    background: var(--fill-soft);
    border-bottom: 1px solid var(--divider);
  }
  .routing .input {
    min-width: 90px;
    flex: 1;
    width: 0;
    font-size: var(--text-sm);
  }
  .linkbar {
    justify-content: space-between;
  }
  .provider {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 12px;
    gap: 8px;
    flex-wrap: wrap;
  }
  .provider .plain {
    margin: 0;
  }
  .choose {
    display: grid;
    gap: 10px;
    justify-items: center;
    width: min(380px, 100%);
    margin: auto;
    padding: 22px;
  }
  .choose strong {
    font-size: var(--text-lg);
    margin-bottom: 6px;
  }
  .choose p,
  .setup code {
    font-size: var(--text-sm);
    color: var(--fg-muted);
    overflow-wrap: anywhere;
    max-width: 100%;
  }
  .choose button {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 13px 16px;
    width: 100%;
    border-radius: 10px;
    border: 1px solid var(--divider);
    background: var(--surface);
    font-weight: 600;
  }
  .choose button:hover {
    color: var(--accent);
    border-color: var(--accent);
  }
  .title {
    flex: 1;
    overflow: hidden;
    text-align: center;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .tool {
    display: flex;
    padding: 3px;
    border: 0;
    background: none;
    color: var(--fg-muted);
  }

  .tool:disabled {
    opacity: 0.4;
  }

  .body {
    overflow: auto;
    color: var(--fg);
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: var(--content-bg);
  }

  .setup {
    width: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    margin: auto;
    padding: 20px;
    max-width: 420px;
  }

  .path {
    display: flex;
    flex-direction: column;
    gap: 4px;
    width: 100%;
    font-size: var(--text-sm);
    color: var(--fg-muted);
  }

  .path small {
    color: var(--fg-subtle);
  }

  .notice {
    flex-wrap: wrap;
    display: flex;
    align-items: flex-start;
    gap: 12px;
    margin: 10px 14px 0;
    padding: 10px 12px;
    border-radius: 10px;
    background: var(--fill-soft);
    font-size: var(--text-sm);
  }

  .notice .btn {
    flex: none;
    white-space: nowrap;
  }

  .notice p {
    margin: 2px 0 0;
    color: var(--fg-muted);
  }

  .list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 12px 16px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .start {
    margin: auto 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
  }

  .suggestions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 6px;
  }

  .chip {
    padding: 5px 11px;
    border: 1px solid var(--divider);
    border-radius: 999px;
    background: var(--surface);
    color: var(--fg);
    font: inherit;
    font-size: var(--text-sm);
    cursor: pointer;
  }

  .chip:hover {
    border-color: var(--accent);
  }

  .turn {
    display: flex;
    flex-direction: column;
    max-width: 88%;
  }

  .turn.user {
    align-self: flex-end;
  }

  .turn.assistant {
    align-self: flex-start;
    gap: 6px;
    width: 88%;
  }

  .bubble {
    padding: 8px 12px;
    border-radius: 14px 14px 4px 14px;
    background: var(--accent);
    color: var(--fg-on-accent);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .answer {
    padding: 8px 12px;
    border-radius: 14px 14px 14px 4px;
    background: var(--fill-soft);
  }

  .step {
    font-size: var(--text-sm);
    color: var(--fg-muted);
  }

  .step summary {
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 2px 0;
    cursor: default;
    list-style: none;
  }

  .step summary::-webkit-details-marker {
    display: none;
  }

  .step summary::before {
    content: '›';
    width: 8px;
    color: var(--fg-subtle);
    transition: transform var(--dur-fast) var(--ease-out);
  }

  .step[open] summary::before {
    transform: rotate(90deg);
  }

  .dot {
    flex: none;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--ok);
  }

  .dot.busy {
    background: var(--warn);
  }

  .step.failed .dot {
    background: var(--danger);
  }

  .what {
    color: var(--fg);
  }

  .args {
    overflow: hidden;
    color: var(--fg-subtle);
    font-family: var(--font-mono);
    font-size: 0.92em;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .state {
    margin-inline-start: auto;
    color: var(--fg-subtle);
  }

  .result {
    max-height: 220px;
    margin: 4px 0 2px 15px;
    padding: 8px 10px;
    overflow: auto;
    border-radius: 8px;
    background: var(--chart-surface);
    box-shadow: inset 0 0 0 1px var(--divider-soft);
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    white-space: pre-wrap;
  }

  .code {
    margin: 0 0 8px;
    border-radius: 8px;
    background: var(--chart-surface);
    box-shadow: inset 0 0 0 1px var(--divider-soft);
  }

  .code pre {
    margin: 0;
    padding: 8px 10px 4px;
    font-family: var(--font-mono);
    font-size: var(--text-sm);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .code-tools {
    display: flex;
    justify-content: flex-end;
    gap: 6px;
    padding: 2px 6px 6px;
  }

  .code-tools .btn {
    display: flex;
    align-items: center;
    gap: 5px;
  }

  .plain {
    align-self: flex-start;
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent);
    font: inherit;
    font-size: var(--text-xs);
    cursor: pointer;
  }

  .muted {
    margin: 0;
    color: var(--fg-subtle);
    font-size: var(--text-sm);
  }

  .ended {
    align-self: center;
  }

  .error {
    margin: 0;
    color: var(--danger);
    font-size: var(--text-sm);
  }

  .composer {
    display: flex;
    align-items: flex-end;
    gap: 8px;
    padding: 10px 14px 4px;
    border-top: 1px solid var(--divider-soft);
  }

  .composer .btn {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .composer textarea {
    min-width: 0;
    flex: 1;
    resize: none;
    min-height: 44px;
    max-height: 160px;
    font: inherit;
  }

  .using {
    margin: 0;
    padding: 0 14px 8px;
    color: var(--fg-subtle);
    font-size: var(--text-xxs);
  }
</style>

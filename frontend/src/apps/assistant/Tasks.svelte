<script lang="ts">
  import type { Provider } from '../../lib/api/assistant'
  import { providers } from '../../lib/api/assistant'
  import { t } from '../../lib/i18n'
  import { servers, type Server } from '../../lib/stores/servers.svelte'
  import { terminalTabs } from '../../lib/stores/terminalTabs.svelte'
  import Dialog from '../../lib/ui/Dialog.svelte'
  import Icon from '../../lib/ui/Icon.svelte'
  import { chats, type Thread } from './chats.svelte'
  import { batchLimit, type TaskInput } from './taskGroup.svelte'

  let { chat, targets, provider }: { chat: Thread; targets: Server[]; provider: Provider } =
    $props()
  const a = t.assistant
  const r = t.servers.run
  let rows = $state<TaskInput[]>([])
  let agent = $state<Provider>('codex')
  const total = $derived(chats.groups.flat().length)
  const busy = $derived(chats.groups.flat().filter((t) => t.busy).length)
  const available = $derived(rows.every((row) => targets.some((t) => t.id === row.serverID)))
  const host = (id: string) => servers.list.find((s) => s.id === id)?.name ?? id

  function create() {
    agent = provider
    const serverID = targets.some((t) => t.id === chat.serverID)
      ? chat.serverID
      : (targets[0]?.id ?? '')
    rows = [
      { serverID, prompt: chat.draft },
      { serverID, prompt: '' },
    ]
  }
  function add() {
    const last = rows.at(-1)
    if (last && rows.length < batchLimit) rows.push({ ...last })
  }
  function start() {
    if (!available) return
    void chats.startTasks(rows, agent)
    rows = []
  }
  function reveal(thread: Thread) {
    if (!thread.target) return
    chats.selected = thread
    if (servers.activeId !== thread.serverID) servers.select(thread.serverID)
    terminalTabs.reveal(thread.target)
  }
</script>

<div class="bar">
  <button class="btn btn-sm" onclick={create} disabled={!targets.length}>
    <Icon name="plus" size={12} />{a.tasks}
  </button>
  {#if total}
    <button
      class="toggle"
      aria-expanded={chats.expanded}
      onclick={() => (chats.expanded = !chats.expanded)}
    >
      {r.state.running}
      {busy} / {total}
      <Icon name="chevronDown" size={12} />
    </button>
  {/if}
</div>
{#if total && chats.expanded}
  <div class="groups">
    {#each chats.groups as group (group[0]?.chat.id)}
      {@const active = group.filter((t) => t.busy)}
      <section>
        <div class="head">
          <span
            >{group[0]?.chat.provider && providers[group[0].chat.provider]} · {r.state.done}
            {group.filter((t) => t.status === 'done').length}/{group.length}</span
          >
          {#if active.length}
            <button class="btn btn-sm" onclick={() => active.forEach((t) => chats.cancelTask(t))}
              >{r.stopAll}</button
            >
          {:else}
            <button
              class="btn btn-sm"
              aria-label={t.window.close}
              onclick={() => (chats.groups = chats.groups.filter((g) => g !== group))}
              ><Icon name="close" size={11} /></button
            >
          {/if}
        </div>
        {#each group as task (task.chat.id)}
          {@const tab = task.chat.target}
          {@const status = chats.reviews.some((x) => x.chat === task.chat)
            ? 'waiting'
            : task.status}
          <div class="job" class:chosen={chat === task.chat}>
            <button
              class="jump"
              disabled={!tab && !task.turn}
              onclick={() => (chats.selected = task.chat)}
            >
              <span
                >{host(task.chat.serverID)}{tab ? ' #' + tab.tabId : ''} · {task.prompt ||
                  a.openTerminal}</span
              >
              {#if task.result || task.failed}<small>{task.result || a.linkFailed}</small>{/if}
            </button>
            <span class:bad={status === 'failed'} class:live={task.busy}>{r.state[status]}</span>
            <button
              class="btn btn-sm"
              aria-label={t.apps.terminal}
              title={t.apps.terminal}
              disabled={!tab}
              onclick={() => reveal(task.chat)}><Icon name="terminal" size={12} /></button
            >
            {#if task.busy}
              <button
                class="btn btn-sm"
                aria-label={a.stop}
                title={a.stop}
                onclick={() => chats.cancelTask(task)}><Icon name="stop" size={12} /></button
              >
            {/if}
          </div>
        {/each}
      </section>
    {/each}
  </div>
{/if}

<Dialog
  open={rows.length > 0}
  title={a.tasks + ' · ' + providers[agent]}
  onclose={() => (rows = [])}
  width={580}
>
  <p>{a.taskHint}</p>
  {#each rows as row, i (row)}
    <div class="row">
      <span>{i + 1}</span>
      <select class="input" aria-label={a.target + ' ' + (i + 1)} bind:value={row.serverID}>
        {#each targets as s (s.id)}<option value={s.id}>{s.name} · {s.host}</option>{/each}
      </select>
      <textarea
        class="input"
        rows="2"
        placeholder={a.taskPrompt}
        aria-label={a.taskPrompt + ' ' + (i + 1)}
        bind:value={row.prompt}></textarea>
      <button
        class="btn btn-sm"
        disabled={rows.length < 2}
        aria-label={t.window.close + ' ' + (i + 1)}
        onclick={() => rows.splice(i, 1)}><Icon name="close" size={12} /></button
      >
    </div>
  {/each}
  <button class="btn btn-sm" disabled={rows.length >= batchLimit} onclick={add}>
    <Icon name="plus" size={12} />{a.addTask}
  </button>
  {#snippet footer()}
    <button class="btn" onclick={() => (rows = [])}>{t.common.cancel}</button>
    <button class="btn btn-primary" disabled={!available} onclick={start}
      >{a.startTasks} ({rows.length})</button
    >
  {/snippet}
</Dialog>

<style>
  .bar,
  .row,
  .head,
  .job,
  .toggle,
  .bar button {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .bar,
  .head {
    justify-content: space-between;
  }
  .bar {
    padding: 6px 12px 0;
  }
  .toggle,
  .jump {
    border: 0;
    background: transparent;
    padding: 3px 0;
    color: inherit;
    cursor: pointer;
    font: inherit;
  }
  .toggle,
  .head,
  small {
    font-size: var(--text-xs);
    color: var(--fg-muted);
  }
  .groups {
    margin: 6px 10px 0;
    max-height: 182px;
    overflow: auto;
    flex: none;
    border-radius: 8px;
    border: 1px solid var(--divider);
    font-size: var(--text-sm);
  }
  section + section {
    border-top: 1px solid var(--divider);
  }
  .head,
  .job {
    padding: 4px 8px;
  }
  .head {
    background: var(--fill-soft);
  }
  .job.chosen,
  .job:hover {
    background: var(--accent-soft);
  }
  .jump {
    display: grid;
    flex: 1;
    min-width: 0;
    text-align: start;
    gap: 2px;
  }
  .jump span,
  small {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .jump:disabled {
    cursor: default;
  }
  .bad {
    color: var(--danger);
  }
  .live {
    color: var(--accent);
  }
  .row {
    margin-bottom: 10px;
  }
  .row select {
    max-width: 35%;
    min-width: 85px;
  }
  .row textarea {
    font: inherit;
    resize: vertical;
    min-width: 0;
    flex: 1;
  }
  p {
    margin-top: 0;
    color: var(--fg-muted);
  }
</style>

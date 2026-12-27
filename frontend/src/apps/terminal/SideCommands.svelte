<script lang="ts">
  import { t } from '../../lib/i18n'
  import { load, save } from '../../lib/stores/persist'
  import { servers } from '../../lib/stores/servers.svelte'
  import { snippets } from '../../lib/stores/snippets.svelte'
  import Dialog from '../../lib/ui/Dialog.svelte'
  import Icon from '../../lib/ui/Icon.svelte'
  import { openSnippets } from '../../lib/wm/intents.svelte'
  import { commandGroups, fillVars, secretVar, varsIn } from '../snippets/extras'
  import type { Snippet } from '../snippets/snippets'
  import { isTypable, multiline } from './typeInput'

  let {
    serverID,
    enabled,
    ontype,
  }: {
    serverID: string
    enabled: boolean
    ontype: (text: string, run: boolean) => void
  } = $props()
  const s = t.snippets
  let query = $state('')
  let descending = $state(load('commandsDescending', false))
  let folded = $state(load<string[]>('commandsFolded', []))
  const groups = $derived(commandGroups(snippets.list, serverID, query, descending))
  let pending = $state.raw<{ row: Snippet; run: boolean } | null>(null)
  let values = $state<Record<string, string>>({})
  const text = $derived(pending ? fillVars(pending.row.command, values) : '')
  const valid = (command: string) => isTypable(command.replace(/\r?\n/g, ''))
  function choose(row: Snippet, run: boolean) {
    const names = varsIn(row.command)
    if (!run && !names.length && !multiline(row.command) && valid(row.command)) {
      ontype(row.command, false)
      return
    }
    values = Object.fromEntries(names.map((name) => [name, '']))
    pending = { row, run }
  }
  function cancel() {
    pending = null
    values = {}
  }
  function manage(tag?: string) {
    if (tag !== undefined) snippets.draft = { command: '', serverID, tags: tag }
    openSnippets(servers.activeId)
  }
</script>

<div class="tools">
  <input
    type="search"
    class="input"
    placeholder={s.search}
    aria-label={s.search}
    bind:value={query}
  />
  <button
    dir="ltr"
    title={descending ? s.ascending : s.descending}
    onclick={() => {
      descending = !descending
      save('commandsDescending', descending)
    }}>{descending ? s.descending : s.ascending}</button
  >
  <button aria-label={s.add} title={s.add} onclick={() => manage('')}
    ><Icon name="plus" size={15} /></button
  >
</div>
<div class="groups">
  {#each groups as group (group.tag)}
    {@const key = group.tag.toLowerCase()}
    {@const open = !!query || !folded.includes(key)}
    <div class="group">
      <button
        class="label"
        aria-expanded={open}
        onclick={() => {
          if (query) query = ''
          folded = open
            ? [...folded.filter((x) => x !== key), key]
            : folded.filter((x) => x !== key)
          save('commandsFolded', folded)
        }}
      >
        <Icon name={open ? 'chevronDown' : 'chevronRight'} size={12} />
        <span>{group.tag || s.untagged}</span>
        <small>{group.commands.length}</small>
      </button>
      <button aria-label={s.add} title={s.add} onclick={() => manage(group.tag)}
        ><Icon name="plus" size={13} /></button
      >
    </div>
    {#if open}
      {#each group.commands as row (row.id)}
        <div class="row">
          <button
            class="label"
            disabled={!enabled}
            title={s.typeHint}
            onclick={() => choose(row, false)}
          >
            <span>{row.name}<code>{row.command}</code></span>
          </button>
          <button
            disabled={!enabled}
            aria-label={s.run + ' ' + row.name}
            title={s.run}
            onclick={() => choose(row, true)}><Icon name="play" size={13} /></button
          >
        </div>
      {/each}
    {/if}
  {:else}
    <p>{query ? s.noMatch : s.empty}</p>
  {/each}
</div>
<button class="manage" onclick={() => manage()}
  ><Icon name="settings" size={13} />{t.apps.snippets}</button
>
{#if pending}
  {@const row = pending.row}
  {@const run = pending.run}
  <Dialog
    open
    title={row.name + ' · ' + (serverID ? servers.active?.name : t.terminal.localTab)}
    onclose={cancel}
  >
    {#each varsIn(row.command) as name (name)}
      <label
        >{name}<input
          class="input"
          autocomplete="off"
          type={secretVar(name) ? 'password' : 'text'}
          bind:value={values[name]}
        /></label
      >
    {/each}
    <pre>{text}</pre>
    {#if !valid(text)}{t.terminal.inputRefused}
    {:else if run}{s.runWarning}
    {:else if multiline(text)}{s.multilineBody}
    {:else}{s.fillHint}{/if}
    {#snippet footer()}
      <button class="btn" onclick={cancel}>{s.cancel}</button>
      <button
        class="btn {run ? 'btn-danger' : 'btn-primary'}"
        disabled={!enabled ||
          !snippets.list.includes(row) ||
          !valid(text) ||
          !text.trim() ||
          Object.values(values).some((v) => !v.trim())}
        onclick={() => {
          ontype(text.replace(/\r\n/g, '\n'), run)
          cancel()
        }}>{run ? s.run : s.insert}</button
      >
    {/snippet}
  </Dialog>
{/if}

<style>
  .tools,
  .row,
  .group,
  .manage,
  button:not(.btn) {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .tools {
    padding: 10px;
  }
  .tools input {
    flex: 1;
    min-width: 0;
    font-size: inherit;
  }
  button:not(.btn) {
    border: 0;
    background: none;
    padding: 6px;
    color: var(--fg-muted);
    border-radius: 6px;
    white-space: nowrap;
  }
  button:not(.btn):hover:enabled {
    color: var(--accent);
    background: var(--fill-soft);
  }
  button:disabled {
    opacity: 0.55;
  }
  .groups {
    overflow: auto;
    flex: 1;
    padding: 0 8px 10px;
  }
  .group {
    background: var(--fill-soft);
    border-radius: 7px;
    margin-block: 4px;
    font-weight: 600;
  }
  button.label {
    flex: 1;
    text-align: start;
    min-width: 0;
    color: var(--fg);
  }
  .row {
    padding-inline-start: 16px;
  }
  span,
  code {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    display: block;
  }
  code,
  small,
  p {
    font-size: var(--text-xs);
    color: var(--fg-subtle);
  }
  code {
    margin-top: 3px;
    font-family: var(--font-mono);
  }
  small {
    margin-inline-start: auto;
  }
  button.manage {
    margin: 6px auto;
  }
  p {
    text-align: center;
  }
  label {
    display: grid;
    gap: 4px;
    margin-bottom: 8px;
  }
  pre {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    user-select: text;
  }
</style>

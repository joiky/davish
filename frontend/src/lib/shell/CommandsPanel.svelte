<script lang="ts">
  import { onDestroy, tick } from 'svelte'
  import { commandGroups, fillVars, secretVar, varsIn } from '../../apps/snippets/extras'
  import type { Snippet } from '../../apps/snippets/snippets'
  import { isTypable, multiline } from '../../apps/terminal/typeInput'
  import { fleetCheck } from '../api/fleet'
  import { hasRuntime } from '../api/runtime'
  import { lang, t } from '../i18n'
  import { servers } from '../stores/servers.svelte'
  import { snippets } from '../stores/snippets.svelte'
  import Dialog from '../ui/Dialog.svelte'
  import Icon from '../ui/Icon.svelte'
  import { typeOwnCommand } from '../wm/intents.svelte'
  import Popover from './Popover.svelte'

  let {
    open,
    onclose,
    onstep,
  }: {
    open: boolean
    onclose: () => void
    onstep: (dir: -1 | 1) => void
  } = $props()

  const s = t.snippets
  const rtl = lang === 'ar'
  const groups = $derived(open ? commandGroups(snippets.list, servers.activeId) : [])
  let tag = $state(-1)
  let item = $state(-1)
  let buttons = $state<HTMLButtonElement[]>([])
  let flyout = $state<HTMLDivElement>()
  const group = $derived(groups[tag])

  $effect(() => {
    if (!open) tag = item = -1
  })

  // The flyout is a sibling of the scrolling popover, so it isn't clipped.
  function position() {
    const button = buttons[tag]
    if (!button || !flyout) return
    const box = button.getBoundingClientRect()
    const w = flyout.offsetWidth
    const left = rtl ? box.left < w : box.right + w > innerWidth
    flyout.style.left =
      Math.max(4, Math.min(innerWidth - w - 4, left ? box.left - w : box.right)) + 'px'
    flyout.style.top =
      Math.max(4, Math.min(innerHeight - flyout.offsetHeight - 4, box.top - 6)) + 'px'
  }
  $effect(() => {
    if (group && flyout) {
      position()
      document.addEventListener('scroll', position, true)
      return () => document.removeEventListener('scroll', position, true)
    }
  })

  function select(i: number) {
    tag = i
    item = -1
  }

  let pending = $state.raw<{ row: Snippet; warning: boolean } | null>(null)
  let values = $state<Record<string, string>>({})
  const text = $derived(pending ? fillVars(pending.row.command, values) : '')
  const valid = (command: string) => isTypable(command.replace(/\r?\n/g, ''))
  // The parent keys this panel by server. A late check must not run after a switch.
  const serverID = servers.activeId
  let disposed = false
  onDestroy(() => {
    disposed = true
  })
  function current(row: Snippet) {
    return (
      !disposed &&
      servers.activeId === serverID &&
      servers.active?.state === 'connected' &&
      snippets.list.includes(row)
    )
  }
  function run(row: Snippet, command: string) {
    cancel()
    if (current(row) && command.trim() && valid(command))
      typeOwnCommand(serverID, command.replace(/\r\n/g, '\n'), true)
  }
  async function choose(row: Snippet) {
    onclose()
    const vars = varsIn(row.command)
    values = Object.fromEntries(vars.map((name) => [name, '']))
    // A template can change what runs. Always show the expanded command.
    const warning =
      hasRuntime &&
      (await fleetCheck(row.command, 1).then(
        (check) => check.destructive,
        () => true,
      ))
    if (!current(row)) return
    if (warning || vars.length || multiline(row.command) || !valid(row.command))
      pending = { row, warning }
    else run(row, row.command)
  }

  function cancel() {
    pending = null
    values = {}
  }

  async function keys(e: KeyboardEvent) {
    if (!open || !groups.length) return
    const next = rtl ? 'ArrowLeft' : 'ArrowRight'
    const prev = rtl ? 'ArrowRight' : 'ArrowLeft'
    if (!['ArrowDown', 'ArrowUp', next, prev, 'Enter'].includes(e.key)) return
    e.preventDefault()
    e.stopPropagation()
    if (e.key === prev) {
      if (item >= 0) item = -1
      else onstep(rtl ? 1 : -1)
    } else if (e.key === next || e.key === 'Enter') {
      if (!group && e.key === 'Enter') select(0)
      else if (!group) onstep(rtl ? -1 : 1)
      else if (item < 0) item = 0
      else if (e.key === 'Enter') {
        const row = group.commands[item]
        if (row) void choose(row)
      }
    } else {
      const dir = e.key === 'ArrowDown' ? 1 : -1
      if (item >= 0 && group) item = (item + dir + group.commands.length) % group.commands.length
      else select((Math.max(tag, dir > 0 ? -1 : 0) + dir + groups.length) % groups.length)
    }
    await tick()
    const target = item < 0 ? buttons[tag] : flyout?.children[item]
    target?.scrollIntoView({ block: 'nearest' })
  }
</script>

<svelte:window onkeydowncapture={keys} onresize={position} />
<Popover {open} {onclose} label={s.commandsMenu} width={200}>
  {#each groups as g, i (g.tag)}
    <button
      role="menuitem"
      aria-haspopup="menu"
      aria-expanded={tag === i}
      bind:this={buttons[i]}
      class:active={tag === i}
      onpointerenter={() => select(i)}
      onclick={() => select(i)}
    >
      <span>{g.tag || s.untagged}</span>
      <Icon name={rtl ? 'chevronLeft' : 'chevronRight'} size={13} />
    </button>
  {/each}
</Popover>
{#if group}
  <div bind:this={flyout} class="flyout glass" role="menu" aria-label={group.tag || s.untagged}>
    {#each group.commands as row, i (row.id)}
      <button
        role="menuitem"
        class:active={item === i}
        title={row.command}
        onpointerenter={() => (item = i)}
        onclick={() => choose(row)}><span>{row.name}</span></button
      >
    {/each}
  </div>
{/if}

{#if pending}
  {@const row = pending.row}
  <Dialog open title={row.name + ' · ' + servers.active?.name} onclose={cancel}>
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
    {:else if pending.warning}{t.servers.run.destructive}{/if}
    {#snippet footer()}
      <button class="btn" onclick={cancel}>{s.cancel}</button>
      <button
        class="btn {pending?.warning ? 'btn-danger' : 'btn-primary'}"
        disabled={!valid(text) || !text.trim() || Object.values(values).some((v) => !v.trim())}
        onclick={() => run(row, text)}>{s.run}</button
      >
    {/snippet}
  </Dialog>
{/if}

<style>
  .flyout {
    position: fixed;
    z-index: 101;
    width: min(270px, calc(100vw - 8px));
    max-height: calc(100vh - 12px);
    overflow-y: auto;
    padding: 6px;
    background: var(--glass-bg-menu);
    color: var(--fg);
    font-size: var(--text-md);
    border-radius: var(--menu-radius);
  }
  button[role='menuitem'] {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    padding: 5px 10px;
    border: 0;
    border-radius: var(--item-radius);
    background: transparent;
  }
  button[role='menuitem'].active {
    background: var(--accent);
    color: var(--fg-on-accent);
  }
  span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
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

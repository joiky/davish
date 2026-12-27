<script module lang="ts">
  export { default as Commands } from './SideCommands.svelte'
</script>

<script lang="ts">
  import type { Snippet } from 'svelte'
  import { lang, t } from '../../lib/i18n'
  import { save } from '../../lib/stores/persist'
  import Icon from '../../lib/ui/Icon.svelte'
  import type { AppProps } from '../types'

  let {
    win,
    width = $bindable(),
    dragging = $bindable(),
    commands = $bindable(),
    toggleSide,
    local,
    tab,
    saved,
  }: AppProps & {
    width: number
    dragging: boolean
    commands: boolean
    toggleSide: () => void
    local: boolean
    tab: string
    saved: Snippet
  } = $props()
  $effect(() => () => {
    dragging = false
  })
  const s = t.snippets
  let chat = $state<Promise<typeof import('../assistant/AssistantApp.svelte')>>()
  $effect(() => {
    if (!commands && !local) chat ??= import('../assistant/AssistantApp.svelte')
  })
  function select(value: boolean) {
    commands = value
    save('terminalCommands', value)
  }
  function resize(value: number) {
    width = Math.min(560, Math.max(260, value))
  }
  let start = 0
  const sign = lang === 'ar' ? -1 : 1
</script>

<aside aria-label={s.sidebar} style:width="{width}px">
  <button
    class="handle"
    class:dragging
    title={s.sidebar}
    aria-label={s.sidebar}
    onpointerdown={(e) => {
      start = e.clientX + width * sign
      e.currentTarget.setPointerCapture(e.pointerId)
      dragging = true
    }}
    onpointermove={(e) => {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) resize((start - e.clientX) * sign)
    }}
    onlostpointercapture={() => {
      dragging = false
      save('terminalSideWidth', width)
    }}
    onkeydown={(e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
      resize(width + (e.key === 'ArrowLeft' ? 20 : -20) * sign)
      save('terminalSideWidth', width)
    }}
  ></button>
  <header>
    <div class="switch">
      <button aria-pressed={!commands} onclick={() => select(false)}
        ><Icon name="zap" size={13} />{s.chat}</button
      >
      <button aria-pressed={commands} onclick={() => select(true)}
        ><Icon name="terminal" size={13} />{s.commandsMenu}</button
      >
    </div>
    <button aria-label={t.window.close} title={t.window.close} onclick={toggleSide}
      ><Icon name="close" size={14} /></button
    >
  </header>
  {#if commands}
    {@render saved()}
  {:else if local}
    <p>{s.remoteChat}</p>
  {/if}
  {#if chat}
    <div class="chat" hidden={commands || local}>
      {#await chat then assistant}
        {#if tab}
          {#key tab}<assistant.default {win} {tab} />{/key}
        {:else if !local}
          <p>{t.assistant.notConnected}</p>
        {/if}
      {/await}
    </div>
  {/if}
</aside>

<style>
  aside {
    position: relative;
    display: flex;
    flex: none;
    flex-direction: column;
    min-width: 0;
    max-width: min(52%, 560px);
    border-inline-start: 1px solid var(--divider);
    background: var(--content-bg);
    color: var(--fg);
    font-size: var(--text-sm);
  }
  .handle {
    position: absolute;
    inset-block: 0;
    inset-inline-start: -4px;
    width: 8px;
    padding: 0;
    cursor: col-resize;
    touch-action: none;
    z-index: 2;
  }
  .handle.dragging,
  .handle:hover,
  .handle:focus-visible {
    background: var(--accent);
    opacity: 0.4;
  }
  @container (max-width: 660px) {
    aside {
      position: absolute;
      inset-block: 0;
      inset-inline-end: 0;
      max-width: 95%;
      z-index: 6;
      box-shadow: var(--glass-shadow);
    }
  }
  header,
  .switch,
  button {
    display: flex;
    align-items: center;
    gap: 5px;
  }
  header {
    padding: 9px 8px 9px 12px;
    border-bottom: 1px solid var(--divider);
  }
  .switch {
    flex: 1;
    padding: 3px;
    background: var(--fill-soft);
    border-radius: 9px;
  }
  button {
    border: 0;
    background: none;
    color: var(--fg-muted);
    justify-content: center;
    border-radius: 6px;
    padding: 5px 7px;
  }
  .switch button {
    flex: 1;
  }
  button:hover {
    color: var(--fg);
  }
  button[aria-pressed='true'] {
    color: var(--fg);
    font-weight: 600;
    background: var(--surface);
    box-shadow: 0 1px 3px #0002;
  }
  .chat:not([hidden]) {
    display: flex;
    flex: 1;
    min-height: 0;
    flex-direction: column;
  }
  p {
    padding: 14px;
    color: var(--fg-muted);
  }
</style>

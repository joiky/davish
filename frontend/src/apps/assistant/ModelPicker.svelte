<script lang="ts">
  import { providers, type Provider } from '../../lib/api/assistant'
  import { t } from '../../lib/i18n'
  import Dialog from '../../lib/ui/Dialog.svelte'
  import Icon from '../../lib/ui/Icon.svelte'
  import { chats } from './chats.svelte'
  import {
    effortLevels,
    levels,
    supportsOpus55,
    normalizeModel,
    presets,
    supportsFast,
    validModel,
  } from './models'
  let { provider, version }: { provider: Provider; version: string } = $props()
  const a = t.assistant
  const current = $derived(chats.models[provider])
  let open = $state(false)
  let selection = $state('')
  let custom = $state('')
  let draft = $state(normalizeModel('codex'))
  const model = $derived(selection === '*' ? custom.trim() : selection)
  const efforts = $derived(effortLevels(provider, model))
  const opus = $derived(provider !== 'claude' || supportsOpus55(version))
  const fast = $derived(opus && supportsFast(provider, model))
  const summary = $derived(
    [current.model || a.model, current.effort, current.fast ? 'Fast' : '']
      .filter(Boolean)
      .join(' · '),
  )
  function edit(reset = false) {
    draft = reset ? normalizeModel(provider) : { ...current }
    selection = draft.model && !presets[provider].includes(draft.model) ? '*' : draft.model
    custom = selection === '*' ? draft.model : ''
    open = true
  }
</script>

<button class="btn btn-sm picker" title={a.modelSettings + ' · ' + summary} onclick={() => edit()}>
  <Icon name="settings" size={13} /><span>{summary}</span>
</button>
{#if open}
  <Dialog open title={providers[provider] + ' · ' + a.modelSettings} onclose={() => (open = false)}>
    <div class="options">
      <label
        >{a.model}
        <select class="input" bind:value={selection}>
          <option value="">{a.modelDefault}</option>
          {#each presets[provider] as name (name)}<option
              value={name}
              disabled={!opus && name === 'claude-opus-5-5'}>{name}</option
            >{/each}
          <option value="*">{a.customModel}</option>
        </select></label
      >
      {#if selection === '*'}
        <input
          class="input"
          aria-label={a.customModel}
          placeholder={a.customModel}
          bind:value={custom}
          aria-invalid={!!custom && !validModel(model)}
        />
      {/if}
      {#if provider === 'agy'}<small>{a.modelList} <code>agy models</code></small>{/if}
      {#if efforts.length}
        <label
          >{a.modelEffort}<select
            class="input"
            value={efforts.includes(draft.effort) ? draft.effort : ''}
            onchange={(e) => (draft.effort = e.currentTarget.value)}
          >
            <option value="">{a.modelDefault}</option>
            {#each efforts as level (level)}<option value={level}>{level}</option>{/each}
          </select></label
        >
      {/if}
      {#if provider === 'codex'}
        <label
          >{a.verbosity}<select class="input" bind:value={draft.verbosity}>
            <option value="">{a.modelDefault}</option>
            {#each levels as level (level)}<option value={level}>{level}</option>{/each}
          </select></label
        >
      {/if}
      {#if fast}
        <label class="fast"
          ><input type="checkbox" bind:checked={draft.fast} />{a.requestFast}</label
        >
      {/if}
      {#if provider === 'claude'}<small>Fast · claude-opus-5-5 · Claude Code ≥ 2.1.280</small>{/if}
      <small>{a.modelHint}</small>
    </div>
    {#snippet footer()}
      <button class="btn reset" onclick={() => edit(true)}>{a.modelDefault}</button>
      <button class="btn" onclick={() => (open = false)}>{t.common.cancel}</button>
      <button
        class="btn btn-primary"
        disabled={(selection === '*' && !validModel(model)) ||
          (!opus && model === 'claude-opus-5-5')}
        onclick={() => {
          chats.configure(provider, { ...draft, model, fast: fast && draft.fast })
          open = false
        }}>{a.applyModel}</button
      >
    {/snippet}
  </Dialog>
{/if}

<style>
  .picker {
    min-width: 0;
    max-width: 100%;
  }
  .picker span {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    max-width: 16em;
  }
  .options,
  label {
    display: grid;
    gap: 6px;
  }
  .options {
    gap: 12px;
  }
  .fast {
    display: flex;
    align-items: center;
  }
  small {
    color: var(--fg-muted);
    line-height: 1.5;
    font-size: var(--text-sm);
  }
  .reset {
    margin-inline-end: auto;
  }
</style>

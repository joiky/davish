<script lang="ts">
  import { providers, type Provider } from '../../lib/api/assistant'
  import { t } from '../../lib/i18n'
  import Dialog from '../../lib/ui/Dialog.svelte'
  import Icon from '../../lib/ui/Icon.svelte'
  import { chats } from './chats.svelte'
  import { levels, normalizeModel, validModel } from './models'
  let { provider }: { provider: Provider } = $props()
  const a = t.assistant
  const current = $derived(chats.models[provider])
  let open = $state(false)
  let selection = $state('')
  let custom = $state('')
  let draft = $state(normalizeModel('codex'))
  const model = $derived(selection === '*' ? custom.trim() : selection)
  const catalog = $derived(chats.catalogs.get(provider))
  const options = $derived(catalog?.options ?? [])
  const capability = $derived(options.find((option) => option.id === model))
  const efforts = $derived(capability?.efforts ?? [])
  const fast = $derived(capability?.fast ?? false)
  const listed = $derived(options.some((option) => option.id === selection))
  const summary = $derived(
    [current.model || a.model, current.effort, current.fast ? 'Fast' : '']
      .filter(Boolean)
      .join(' · '),
  )
  function edit(reset = false) {
    draft = reset ? normalizeModel(provider) : { ...current }
    selection = draft.model
    void chats.loadCatalog(provider)
    custom = draft.model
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
          {#if !options.some((o) => !o.id)}<option value="">{a.modelDefault}</option>{/if}
          {#if selection && selection !== '*' && !listed}<option value={selection}
              >{selection}</option
            >{/if}
          {#each options as item (item.id)}
            <option value={item.id}
              >{item.name}{item.id && item.name !== item.id ? ' · ' + item.id : ''}</option
            >
          {/each}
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
      <div class="catalog">
        <small role="status"
          >{catalog?.loading ? a.looking : options.length ? a.modelList : a.catalogFailed}</small
        >
        <button
          class="btn btn-sm"
          disabled={catalog?.loading}
          onclick={() => void chats.loadCatalog(provider, true)}>{t.common.refresh}</button
        >
      </div>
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
      {#if capability?.verbosity}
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

      <small>{a.modelHint}</small>
    </div>
    {#snippet footer()}
      <button class="btn reset" onclick={() => edit(true)}>{a.modelDefault}</button>
      <button class="btn" onclick={() => (open = false)}>{t.common.cancel}</button>
      <button
        class="btn btn-primary"
        disabled={catalog?.loading || (selection === '*' && !validModel(model))}
        onclick={() => {
          const preserve = !capability && model === current.model
          chats.configure(provider, {
            model,
            effort: preserve || efforts.includes(draft.effort) ? draft.effort : '',
            fast: (preserve || fast) && draft.fast,
            verbosity: preserve || capability?.verbosity ? draft.verbosity : '',
          })
          open = false
        }}>{a.applyModel}</button
      >
    {/snippet}
  </Dialog>
{/if}

<style>
  .catalog {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .options select {
    width: 100%;
    min-width: 0;
  }
  .options label {
    min-width: 0;
  }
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

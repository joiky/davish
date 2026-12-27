import type { ModelSettings, Provider } from '../../lib/api/assistant'
import { load } from '../../lib/stores/persist'

export const levels = ['low', 'medium', 'high']

export function validModel(value: string) {
  return /^[a-zA-Z0-9][a-zA-Z0-9_./:+-]{0,119}(\[1m\])?$/.test(value)
}

export function normalizeModel(provider: Provider, value?: Partial<ModelSettings>): ModelSettings {
  const model = typeof value?.model === 'string' && validModel(value.model) ? value.model : ''
  const effort = value?.effort ?? ''
  const verbosity = value?.verbosity ?? ''
  return {
    model,
    effort: typeof effort === 'string' && /^[a-z]{1,16}$/.test(effort) ? effort : '',
    fast: value?.fast === true && provider !== 'agy',
    verbosity: provider === 'codex' && levels.includes(verbosity) ? verbosity : '',
  }
}

export function readModels() {
  const saved = load<Partial<Record<Provider, ModelSettings>>>('aiModels', {})
  return {
    codex: normalizeModel('codex', saved?.codex),
    claude: normalizeModel('claude', saved?.claude),
    agy: normalizeModel('agy', saved?.agy),
  }
}

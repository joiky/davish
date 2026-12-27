import type { ModelSettings, Provider } from '../../lib/api/assistant'
import { load } from '../../lib/stores/persist'

export const presets = {
  codex: ['gpt-5.5', 'gpt-5.4', 'gpt-5.4-mini', 'gpt-5.3-codex'],
  claude: ['sonnet', 'opus', 'haiku', 'claude-opus-5-5'],
  agy: ['gemini-pro-orchestrator', 'gemini-4-argon-high'],
}

export function supportsOpus55(version: string) {
  const match = version.match(/(\d+)\.(\d+)\.(\d+)/)
  if (!match) return true
  const [, major = 0, minor = 0, patch = 0] = match.map(Number)
  return major > 2 || (major === 2 && (minor > 1 || (minor === 1 && patch >= 280)))
}

export const levels = ['low', 'medium', 'high']
export function effortLevels(provider: Provider, model: string) {
  if (provider === 'claude')
    return model === 'haiku' ? [] : model === 'sonnet' ? levels : [...levels, 'xhigh', 'max']
  if (provider === 'agy') return ['none', ...levels, 'xhigh', 'max']
  if (model === 'gpt-5.3-codex') return [...levels, 'xhigh']
  return ['none', ...(presets.codex.includes(model) ? [] : ['minimal']), ...levels, 'xhigh']
}

export function supportsFast(provider: Provider, model: string) {
  return provider === 'codex'
    ? !model.endsWith('-mini')
    : provider === 'claude' && model === 'claude-opus-5-5'
}

export function validModel(value: string) {
  return /^[a-zA-Z0-9][a-zA-Z0-9_./:+-]{0,119}(\[1m\])?$/.test(value)
}

export function normalizeModel(provider: Provider, value?: Partial<ModelSettings>): ModelSettings {
  const model = typeof value?.model === 'string' && validModel(value.model) ? value.model : ''
  const effort = value?.effort ?? ''
  const verbosity = value?.verbosity ?? ''
  return {
    model,
    effort: effortLevels(provider, model).includes(effort) ? effort : '',
    fast: value?.fast === true && supportsFast(provider, model),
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

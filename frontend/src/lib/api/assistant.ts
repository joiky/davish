// Typed wrappers for the Assistant bindings (internal/app/assistant.go).
import * as App from '../../../wailsjs/go/app/App'

export const providers = {
  codex: 'Codex',
  claude: 'Claude Code',
  agy: 'Antigravity (agy)',
} as const
export type Provider = keyof typeof providers
export interface AssistantInfo {
  path: string
  login?: string
  version: string
  /** '' when it can run; otherwise why not. */
  problem: '' | 'notFound' | 'unsupported' | 'broken' | 'signedOut'
  detail?: string
}

export const assistantFind = (provider: Provider, cliPath: string) =>
  App.AssistantFind(provider, cliPath) as Promise<AssistantInfo>
export const assistantNative = (
  provider: Provider,
  serverID: string,
  cliPath: string,
  cols: number,
  rows: number,
): Promise<{ session: string; pty: string }> =>
  App.AssistantNative(provider, serverID, cliPath, cols, rows)
export const assistantStart = (provider: Provider, serverID: string, cliPath: string) =>
  App.AssistantStart(provider, serverID, cliPath)
export const assistantSend = (id: string, text: string) => App.AssistantSend(id, text)
export const assistantRespond = (id: string, result: string) => App.AssistantRespond(id, result)
export const assistantStop = (id: string) => App.AssistantStop(id)

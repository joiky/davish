import type { Thread } from './chats.svelte'
import type { Turn } from './conversation.svelte'

export interface TaskInput {
  serverID: string
  prompt: string
}

// Each task holds a shell, a CLI and an approval route. Bound a single
// fan-out, including when requested in natural language.
export const batchLimit = 8

export function requestedTabs(text: string) {
  const match =
    /^(?:(?:请)?(?:帮我|给我)?(?:打开|新建|启动|开启)\s*([2-8二两三四五六七八])\s*个?(?:远程)?终端(?:标签页|窗口)?|(?:please )?(?:open|launch) ([2-8]|two|three|four|five|six|seven|eight) (?:remote )?terminals?)(?:[。.!！])?$/iu.exec(
      text.trim(),
    )
  if (!match) return 0
  const n = (match[1] ?? match[2] ?? '').toLowerCase()
  const words: Record<string, number> = {
    two: 2,
    three: 3,
    four: 4,
    five: 5,
    six: 6,
    seven: 7,
    eight: 8,
    二: 2,
    两: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
  }
  return words[n] ?? Number(n)
}

// Keep the first task's result stable if its terminal is used for more
// questions later. None of the other servers' replies enter its prompt.
export class Task {
  starting = $state(true)
  failed = $state(false)
  cancelled = $state(false)
  turn = $state<Turn>()
  constructor(
    readonly chat: Thread,
    readonly prompt: string,
  ) {}
  get busy() {
    return !this.cancelled && (this.starting || !!this.turn?.busy)
  }
  get status() {
    if (this.cancelled || this.turn?.stopped) return 'stopped'
    if (this.failed || this.turn?.error) return 'failed'
    if (this.starting) return 'queued'
    return this.busy ? 'running' : 'done'
  }
  get result() {
    const text = this.turn?.error || this.turn?.parts.findLast((p) => p.kind === 'text')?.text || ''
    return text.slice(0, 240).replace(/[*`#]/g, '').replace(/\s+/g, ' ').trim()
  }
}

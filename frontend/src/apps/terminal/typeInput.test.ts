import { describe, expect, it } from 'vitest'

import { isTypable, mayType, multiline, runInCurrentTab } from './typeInput'

describe('isTypable', () => {
  it('accepts an ordinary command, spaces, quotes and Unicode', () => {
    expect(isTypable('sudo -e /etc/nginx/nginx.conf')).toBe(true)
    expect(isTypable(`docker exec -it web sh -c 'echo "hi"'`)).toBe(true)
    expect(isTypable('cd -- ~/tệp\\ riêng && ls')).toBe(true)
    expect(isTypable('')).toBe(true)
  })

  it.each([
    ['a new line', 'ls\nid'],
    ['Enter', 'ls\rid'],
    ['Ctrl-U, which erases the typed line', 'sudo -e x\u0015id'],
    ['Ctrl-C', 'a\u0003b'],
    ['Tab, which completes', 'a\tb'],
    ['ESC, so the end of a bracketed paste', 'a\u001b[201~; id'],
    ['DEL', 'a\u007fb'],
    ['a C1 control', 'a\u009bb'],
    ['NUL', 'a\u0000b'],
  ])('refuses %s', (_name, line) => {
    expect(isTypable(line)).toBe(false)
  })
})

describe('mayType', () => {
  it("types the user's own saved command as written, several lines included", () => {
    expect(mayType('cd /srv/app\ngit pull\nsystemctl restart app', true)).toBe(true)
    expect(mayType('for f in *; do\n\techo "$f"\ndone', true)).toBe(true)
  })

  it('still refuses a line Davish built that holds a control character', () => {
    expect(mayType('sudo rm -- /tmp/x\u0015touch PWNED\n')).toBe(false)
    expect(mayType('sudo rm -- /tmp/x\u0015touch PWNED\n', false)).toBe(false)
  })

  it('types a line Davish built when it has none', () => {
    expect(mayType('sudo -e /etc/hosts')).toBe(true)
  })
})

describe('multiline', () => {
  it('finds a line break of either kind, and nothing else', () => {
    expect(multiline('uptime')).toBe(false)
    expect(multiline('ls\nrm -rf x')).toBe(true)
    expect(multiline('ls\r')).toBe(true)
    expect(multiline('echo "a\\nb"')).toBe(false)
  })
})

describe('runInCurrentTab', () => {
  const request = { serverID: 's1', own: true, run: true, input: 'pwd' }
  it('pastes and submits once in the existing remote session', () => {
    const events: string[] = []
    const term = {
      paste: (text: string) => events.push(text),
      input: (key: string) => events.push(key),
      focus: () => events.push('focus'),
    }
    expect(runInCurrentTab(request, {}, term)).toBe(true)
    expect(events).toEqual(['pwd', '\r', 'focus'])
  })

  it('leaves local, unavailable and prefilled tabs alone and preserves insert-only requests', () => {
    const unexpected = () => {
      throw new Error('unexpected terminal input')
    }
    const term = { paste: unexpected, input: unexpected, focus: unexpected }
    expect(runInCurrentTab(request, { local: true }, term)).toBe(false)
    expect(runInCurrentTab(request, {}, undefined)).toBe(false)
    expect(runInCurrentTab(request, { startInput: 'ls' }, term)).toBe(false)
    expect(runInCurrentTab({ ...request, run: false }, {}, term)).toBe(false)
    expect(runInCurrentTab({ ...request, own: false }, {}, term)).toBe(false)
  })
})

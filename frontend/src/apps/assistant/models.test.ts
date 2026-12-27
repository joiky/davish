import { expect, it } from 'vitest'
import { normalizeModel, supportsOpus55 } from './models'

it('limits fast mode and effort by provider and model', () => {
  expect(supportsOpus55('2.1.156 (Claude Code)')).toBe(false)
  expect(supportsOpus55('2.1.280 (Claude Code)')).toBe(true)
  const options = { model: 'haiku', effort: 'max', fast: true, verbosity: 'high' }
  expect(normalizeModel('claude', options)).toEqual({
    model: 'haiku',
    effort: '',
    fast: false,
    verbosity: '',
  })
  expect(normalizeModel('agy', options)).toMatchObject({
    effort: 'max',
    fast: false,
    verbosity: '',
  })
  expect(normalizeModel('codex', { ...options, model: 'gpt-5.4-mini' })).toMatchObject({
    effort: '',
    fast: false,
    verbosity: 'high',
  })
})

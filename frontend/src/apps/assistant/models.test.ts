import { expect, it } from 'vitest'
import { normalizeModel } from './models'

it('preserves CLI capabilities without guessing from a model name', () => {
  const options = { model: 'future-id', effort: 'persistent', fast: true, verbosity: 'high' }
  expect(normalizeModel('codex', options)).toEqual(options)
  expect(normalizeModel('agy', options)).toMatchObject({ fast: false, verbosity: '' })
  expect(normalizeModel('claude', { model: '', fast: true }).fast).toBe(true)
})

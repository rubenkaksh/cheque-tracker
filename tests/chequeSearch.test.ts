import { describe, expect, it } from 'vitest'
import { matchesChequeSearch } from '../src/lib/chequeSearch'

describe('cheque search', () => {
  const c = { party: 'Mountain Traders', chequeNoNorm: '123456', amountPaisa: 2500050n }
  it('matches exact rupee amounts including grouping and decimals', () => {
    expect(matchesChequeSearch(c, 'NPR 25,000.50')).toBe(true)
    expect(matchesChequeSearch(c, '25000')).toBe(false)
    expect(matchesChequeSearch(c, '123456')).toBe(true)
  })
  it('keeps party and explicit cheque number searches', () => {
    expect(matchesChequeSearch(c, 'mountain')).toBe(true)
    expect(matchesChequeSearch(c, '#123456')).toBe(true)
  })
})

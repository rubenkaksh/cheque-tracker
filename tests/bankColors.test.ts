import { describe, expect, it } from 'vitest'
import { BANK_PALETTE, bankColor, nextBankColor } from '../src/lib/bankColors'
import { nextEmpty, draftIssues, type Draft } from '../src/features/cheque/fields'

/** WCAG relative luminance contrast. */
function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl
  }
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}

describe('bank palette', () => {
  it.each(BANK_PALETTE)('%s reads on the cheque paper at >= 4.5:1', (c) => {
    expect(contrast(c, '#fbf8ee')).toBeGreaterThanOrEqual(4.5)
  })

  it('uses the stored colour, else a stable pick from the name', () => {
    expect(bankColor('Any', '#1F5F8B')).toBe('#1f5f8b')
    expect(bankColor('Test Bank X')).toBe(bankColor('Test Bank X'))
    expect(BANK_PALETTE).toContain(bankColor('Test Bank X', 'not-a-colour'))
  })

  it('next colour is the least used, ties in palette order', () => {
    expect(nextBankColor([])).toBe(BANK_PALETTE[0])
    expect(nextBankColor([BANK_PALETTE[0]])).toBe(BANK_PALETTE[1])
    expect(nextBankColor([...BANK_PALETTE, BANK_PALETTE[0]])).toBe(BANK_PALETTE[1])
  })
})

describe('cheque fields', () => {
  const d: Draft = { party: '', amount: '', chequeNo: '', note: '', status: 'in_office', receivedDate: '2026-01-01' }

  it('next empty field follows the owner order and wraps around', () => {
    expect(nextEmpty(d, null)).toBe('party')
    expect(nextEmpty({ ...d, party: 'P' }, 'party')).toBe('bank')
    expect(nextEmpty({ ...d, amount: '5' }, 'amount')).toBe('chequeNo')
    expect(nextEmpty({ ...d, chequeNo: 'ABCD' }, 'chequeNo')).toBe('maturityDate')
    expect(nextEmpty({ ...d, note: 'n' }, 'note')).toBe('party')
    expect(nextEmpty(d, 'maturityDate', new Set(['agent', 'note']))).toBe('party')
  })

  it('maps validation issues onto fields', () => {
    const i = draftIssues({ ...d, status: 'with_agent', maturityDate: '2026-02-01' })
    expect(i.party).toBe('Party is required')
    expect(i.bank).toBe('Bank is required')
    expect(i.agent).toBeTruthy()
  })
})

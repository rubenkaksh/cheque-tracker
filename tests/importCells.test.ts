import { describe, expect, it } from 'vitest'
import { addMonthsIso, bankKey, chequeKey, parseAmount, parseChequeNo, parseDate, parseStatus } from '../src/features/import/cells'
import { bsToAd } from '../src/lib/bsdate'

describe('parseAmount', () => {
  it('reads numbers and rupee text to paisa', () => {
    expect(parseAmount(125000)).toEqual({ ok: true, value: 12500000n })
    expect(parseAmount(1234.5)).toEqual({ ok: true, value: 123450n })
    expect(parseAmount('Rs. 1,25,000/-')).toEqual({ ok: true, value: 12500000n })
    expect(parseAmount('NPR 48,500.75')).toEqual({ ok: true, value: 4850075n })
    expect(parseAmount('१२,५००')).toEqual({ ok: true, value: 1250000n })
  })
  it('rejects empty, zero, negative and text', () => {
    for (const c of [null, '', 0, -5, 'abc', '12.345']) expect(parseAmount(c).ok).toBe(false)
  })
})

describe('parseDate', () => {
  it('reads BS text and says so', () => {
    expect(parseDate('2083-08-15')).toEqual({ ok: true, value: { ad: bsToAd(2083, 8, 15), cal: 'BS' } })
    expect(parseDate('15/08/2083')).toEqual({ ok: true, value: { ad: bsToAd(2083, 8, 15), cal: 'BS' } })
    expect(parseDate('15 Mangsir 2083')).toEqual({ ok: true, value: { ad: bsToAd(2083, 8, 15), cal: 'BS' } })
    expect(parseDate('२०८३/०८/१५')).toEqual({ ok: true, value: { ad: bsToAd(2083, 8, 15), cal: 'BS' } })
  })
  it('reads AD text, Excel dates and serials', () => {
    expect(parseDate('2026-11-20')).toEqual({ ok: true, value: { ad: '2026-11-20', cal: 'AD' } })
    expect(parseDate('20/11/2026')).toEqual({ ok: true, value: { ad: '2026-11-20', cal: 'AD' } })
    expect(parseDate('11/20/2026')).toEqual({ ok: true, value: { ad: '2026-11-20', cal: 'AD' } })
    expect(parseDate('20-Nov-2026')).toEqual({ ok: true, value: { ad: '2026-11-20', cal: 'AD' } })
    expect(parseDate({ y: 2026, m: 11, d: 20 })).toEqual({ ok: true, value: { ad: '2026-11-20', cal: 'AD' } })
    expect(parseDate(46346)).toEqual({ ok: true, value: { ad: '2026-11-20', cal: 'AD' } })
    expect(parseDate('2026-11-20 00:00:00')).toEqual({ ok: true, value: { ad: '2026-11-20', cal: 'AD' } })
  })
  it('treats an Excel date in year 2083 as BS (a BS date typed into Excel)', () => {
    expect(parseDate({ y: 2083, m: 9, d: 1 })).toEqual({ ok: true, value: { ad: bsToAd(2083, 9, 1), cal: 'BS' } })
  })
  it('rejects impossible dates with a reason', () => {
    const r = parseDate('2083-13-01')
    expect(r.ok).toBe(false)
    expect(parseDate('2083-08-33').ok).toBe(false)
    expect(parseDate('soon').ok).toBe(false)
  })
})

describe('cheque numbers, banks, status', () => {
  it('normalises cheque numbers like create_cheque and keys without leading zeros', () => {
    expect(parseChequeNo('000-123 456')).toEqual({ ok: true, value: { raw: '000-123 456', norm: '000123456' } })
    expect(parseChequeNo(100001)).toEqual({ ok: true, value: { raw: '100001', norm: '100001' } })
    expect(parseChequeNo('12').ok).toBe(false)
    expect(chequeKey('000123456')).toBe(chequeKey('123456'))
  })
  it('matches bank names loosely', () => {
    expect(bankKey('Test Bank Everest Ltd.')).toBe(bankKey('test bank  everest'))
    expect(bankKey('Nabil Bank Limited')).toBe(bankKey('NABIL BANK'))
  })
  it('reads status words', () => {
    expect(parseStatus('With Agent')).toEqual({ ok: true, value: 'with_agent' })
    expect(parseStatus('PDC')).toEqual({ ok: true, value: 'in_office' })
    expect(parseStatus('Cleared')).toEqual({ ok: true, value: 'closed_full_cash' })
    expect(parseStatus('Bounced')).toEqual({ ok: true, value: 'bounced' })
    expect(parseStatus('maybe').ok).toBe(false)
  })
  it('adds months like Postgres', () => {
    expect(addMonthsIso('2026-01-31', 1)).toBe('2026-02-28')
    expect(addMonthsIso('2026-11-20', 12)).toBe('2027-11-20')
  })
})

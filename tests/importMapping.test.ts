import { beforeEach, describe, expect, it } from 'vitest'
import { autoMap, detectHeaderRow, initialMapping, missingRequired, rememberMapping } from '../src/features/import/mapping'

const HEADERS = ['S.N.', 'Party Name', 'Bank', 'Cheque No', 'Amount (Rs)', 'Received Date', 'Maturity Date', 'Agent', 'Remarks']

describe('column mapping', () => {
  beforeEach(() => localStorage.clear())

  it('auto-detects the usual headers', () => {
    expect(autoMap(HEADERS)).toEqual({
      party: 1, bank: 2, chequeNo: 3, amount: 4, receivedDate: 5, maturityDate: 6, agent: 7, note: 8,
    })
  })

  it('reads "Cheque Date" as the received date, not the cheque number', () => {
    const m = autoMap(['Customer', 'Bank/SACCOS', 'Chq No.', 'Amt', 'Cheque Date', 'Due Date', 'Status'])
    expect(m).toEqual({ party: 0, bank: 1, chequeNo: 2, amount: 3, receivedDate: 4, maturityDate: 5, status: 6 })
    expect(missingRequired(m)).toEqual([])
  })

  it('finds the header row under a title row', () => {
    expect(detectHeaderRow([['Cheque register'], HEADERS, [1, 'A', 'B']])).toBe(1)
  })

  it('remembers a corrected mapping for next time', () => {
    const headers = ['Name', 'Bank', 'No', 'Rs', 'Date', 'Mature']
    const first = initialMapping(headers)
    expect(first.remembered).toBe(false)
    expect(first.mapping.chequeNo).toBeUndefined()
    rememberMapping(headers, { ...first.mapping, chequeNo: 2, maturityDate: 5 })
    const again = initialMapping(headers)
    expect(again.remembered).toBe(true)
    expect(again.mapping.chequeNo).toBe(2)
    expect(again.mapping.maturityDate).toBe(5)
  })
})

import type { Cheque } from '../data/chequeRepo'
import { toPaisa } from './money'

export function matchesChequeSearch(c: Pick<Cheque, 'party' | 'chequeNoNorm' | 'amountPaisa'> & Partial<Pick<Cheque, 'status' | 'receivedPaisa'>>, query: string): boolean {
  const q = query.trim()
  if (!q) return true
  const remaining = /^remaining\s+/i.test(q)
  const amount = q.replace(/^remaining\s+/i, '').replace(/^NPR\s*/i, '').replaceAll(',', '').trim()
  if (/^\d+(?:\.\d{1,2})?$/.test(amount)) {
    try {
      const paisa = BigInt(toPaisa(amount))
      const partPaid = (c.receivedPaisa ?? 0n) > 0n && c.status !== 'closed_full_cash' && c.status !== 'replaced' && c.amountPaisa > (c.receivedPaisa ?? 0n)
      return (partPaid && c.amountPaisa - (c.receivedPaisa ?? 0n) === paisa)
        || (!remaining && (c.chequeNoNorm.includes(q) || c.amountPaisa === paisa))
    } catch { return false }
  }
  const normal = (v: string) => v.toLowerCase().replace(/[\s-]/g, '')
  if (q.startsWith('#')) return normal(c.chequeNoNorm).includes(normal(q.slice(1)))
  const needle = normal(q)
  return normal(c.party).includes(needle) || normal(c.chequeNoNorm).includes(needle)
}

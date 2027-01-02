import type { Cheque } from '../data/chequeRepo'
import { toPaisa } from './money'

export function matchesChequeSearch(c: Pick<Cheque, 'party' | 'chequeNoNorm' | 'amountPaisa'>, query: string): boolean {
  const q = query.trim()
  if (!q) return true
  const amount = q.replace(/^NPR\s*/i, '').replaceAll(',', '').trim()
  if (/^\d+(?:\.\d{1,2})?$/.test(amount)) {
    try { return c.chequeNoNorm.includes(q) || c.amountPaisa === BigInt(toPaisa(amount)) } catch { return false }
  }
  const normal = (v: string) => v.toLowerCase().replace(/[\s-]/g, '')
  if (q.startsWith('#')) return normal(c.chequeNoNorm).includes(normal(q.slice(1)))
  const needle = normal(q)
  return normal(c.party).includes(needle) || normal(c.chequeNoNorm).includes(needle)
}

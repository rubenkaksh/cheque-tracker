import type { Cheque } from '../data/chequeRepo'

/** What is still owed on a cheque: nothing once paid in full or replaced, else face minus payments. */
export function outstandingOf(c: Pick<Cheque, 'status' | 'amountPaisa' | 'receivedPaisa'>): bigint {
  if (c.status === 'closed_full_cash' || c.status === 'replaced') return 0n
  return c.amountPaisa - (c.receivedPaisa ?? 0n)
}

/** Some money came in and some is still owed. */
export function isPartPaid(c: Pick<Cheque, 'status' | 'amountPaisa' | 'receivedPaisa'>): boolean {
  return (c.receivedPaisa ?? 0n) > 0n && outstandingOf(c) > 0n
}

/** A fully paid cheque can also be recognized from its recorded payments. */
export function isPaidInFull(c: Pick<Cheque, 'status' | 'amountPaisa' | 'receivedPaisa'>): boolean {
  return c.status === 'closed_full_cash'
    || (c.amountPaisa > 0n && (c.receivedPaisa ?? 0n) >= c.amountPaisa)
}

import type { Cheque } from '../data/chequeRepo'
import { isTerminal } from '../data/transitions'

/** Open cheque whose maturity date is before today. */
export const isOverdue = (c: Cheque, today: string) => !isTerminal(c.status) && c.maturityDate < today

/**
 * What the Bounced tab lists (owner 2026-12-03): bounced or part-paid cheques, plus overdue ones.
 * Listing only: an overdue cheque keeps its status. Cheques at the bank (deposited, redeposit) are left out.
 */
export const inBouncedList = (c: Cheque, today: string) =>
  c.status === 'bounced' ||
  c.status === 'partial_cash' ||
  (isOverdue(c, today) && c.status !== 'deposited' && c.status !== 'redeposit')

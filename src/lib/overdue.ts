import type { Cheque } from '../data/chequeRepo'
import { isTerminal } from '../data/transitions'

/** Open cheque whose maturity date is before today (it shows as BOUNCED). */
export const isOverdue = (c: Cheque, today: string) => !isTerminal(c.status) && c.maturityDate < today

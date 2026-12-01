/** The cheque's editable fields, the user's fill order, and validation mapped onto them. */
import { chequeFormSchema } from '../../lib/validation'
import type { ChequeStatus } from '../../data/transitions'

export type FieldId =
  | 'party'
  | 'bank'
  | 'amount'
  | 'chequeNo'
  | 'receivedDate'
  | 'maturityDate'
  | 'agent'
  | 'note'

/** Guided create order (owner's priority, 2026-11-29): cheque no sits right after amount. */
export const FIELD_ORDER: FieldId[] = [
  'party',
  'bank',
  'amount',
  'chequeNo',
  'receivedDate',
  'maturityDate',
  'agent',
  'note',
]

export const FIELD_LABEL: Record<FieldId, string> = {
  party: 'Party name',
  bank: 'Bank / SACCOS',
  amount: 'Amount',
  chequeNo: 'Cheque no',
  receivedDate: 'Received date',
  maturityDate: 'Maturity date',
  agent: 'Agent',
  note: 'Remarks',
}

/** Fields picked in a bottom sheet rather than typed on the cheque. */
export const SHEET_FIELDS: ReadonlySet<FieldId> = new Set(['bank', 'receivedDate', 'maturityDate', 'agent'])

/** Fields a cheque cannot be saved without (agent only when status is with_agent). */
export const REQUIRED: ReadonlySet<FieldId> = new Set([
  'party',
  'bank',
  'amount',
  'chequeNo',
  'receivedDate',
  'maturityDate',
])

export interface Draft {
  party: string
  bankId?: string
  /** Rupees as typed, e.g. "1250.50". */
  amount: string
  chequeNo: string
  receivedDate?: string
  maturityDate?: string
  agentId?: string
  note: string
  status: ChequeStatus
}

const PATH_TO_FIELD: Record<string, FieldId> = {
  party: 'party',
  bank: 'bank',
  amount: 'amount',
  chequeNo: 'chequeNo',
  receivedDate: 'receivedDate',
  maturityDate: 'maturityDate',
  agentId: 'agent',
  note: 'note',
}

/** First validation message per field (empty object when the draft is valid). */
export function draftIssues(d: Draft): Partial<Record<FieldId, string>> {
  const r = chequeFormSchema.safeParse({
    party: d.party,
    bank: d.bankId ?? '',
    chequeNo: d.chequeNo,
    amount: d.amount,
    maturityDate: d.maturityDate ?? '',
    receivedDate: d.receivedDate ?? '',
    status: d.status,
    agentId: d.agentId ? d.agentId : null,
    note: d.note,
  })
  const out: Partial<Record<FieldId, string>> = {}
  if (r.success) return out
  for (const i of r.error.issues) {
    const f = PATH_TO_FIELD[String(i.path[0])]
    if (f && !out[f]) out[f] = i.message
  }
  return out
}

export function isFilled(d: Draft, f: FieldId): boolean {
  switch (f) {
    case 'party':
      return d.party.trim() !== ''
    case 'bank':
      return !!d.bankId
    case 'amount':
      return d.amount.trim() !== ''
    case 'chequeNo':
      return d.chequeNo.trim() !== ''
    case 'receivedDate':
      return !!d.receivedDate
    case 'maturityDate':
      return !!d.maturityDate
    case 'agent':
      return !!d.agentId
    case 'note':
      return d.note.trim() !== ''
  }
}

/** The next empty field after `from` in fill order (then from the start), skipping `skip`. */
export function nextEmpty(d: Draft, from: FieldId | null, skip: ReadonlySet<FieldId> = new Set()): FieldId | null {
  const start = from ? FIELD_ORDER.indexOf(from) + 1 : 0
  const order = [...FIELD_ORDER.slice(start), ...FIELD_ORDER.slice(0, start)]
  return order.find((f) => f !== from && !skip.has(f) && !isFilled(d, f)) ?? null
}

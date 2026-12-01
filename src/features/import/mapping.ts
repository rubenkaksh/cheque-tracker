/** Column mapping for the Excel import: header detection, auto-mapping, and the remembered mapping. */

import { cellText, isBlank, type Cell } from './cells'

export type Field =
  | 'party'
  | 'bank'
  | 'amount'
  | 'receivedDate'
  | 'maturityDate'
  | 'agent'
  | 'note'
  | 'chequeNo'
  | 'status'

export interface FieldInfo {
  key: Field
  label: string
  required: boolean
}

/** In the owner's field order (same as the new-cheque card). */
export const FIELDS: FieldInfo[] = [
  { key: 'party', label: 'Party', required: true },
  { key: 'bank', label: 'Bank / SACCOS', required: true },
  { key: 'chequeNo', label: 'Cheque number', required: false },
  { key: 'amount', label: 'Amount', required: true },
  { key: 'receivedDate', label: 'Received date', required: false },
  { key: 'maturityDate', label: 'Maturity date', required: true },
  { key: 'agent', label: 'Agent', required: false },
  { key: 'note', label: 'Remarks', required: false },
  { key: 'status', label: 'Status', required: false },
]

/** Column index per field; a field left out is not imported. */
export type Mapping = Partial<Record<Field, number>>

/** Header words per field. Longer, more specific phrases win over short ones. */
const SYNONYMS: Record<Field, string[]> = {
  party: ['party', 'party name', 'customer', 'customer name', 'client', 'name', 'drawer', 'account name', 'payer', 'from'],
  bank: ['bank', 'bank name', 'saccos', 'bank/saccos', 'bank / saccos', 'bank or saccos', 'drawee', 'drawee bank', 'cooperative'],
  chequeNo: ['cheque no', 'cheque number', 'cheque no.', 'chq no', 'chq no.', 'chq', 'cheque', 'check no', 'check number', 'cheque #', 'chq #', 'ch no'],
  amount: ['amount', 'amt', 'amount (rs)', 'amount rs', 'rs', 'npr', 'rupees', 'value', 'cheque amount'],
  receivedDate: ['received date', 'received', 'date received', 'receive date', 'recd date', 'entry date', 'cheque date', 'issue date', 'date'],
  maturityDate: ['maturity date', 'maturity', 'mature date', 'due date', 'due', 'deposit date', 'encash date', 'clearing date', 'mat date'],
  agent: ['agent', 'agent name', 'collector', 'collected by', 'given to', 'handed to', 'salesman', 'with'],
  note: ['remarks', 'remark', 'note', 'notes', 'comment', 'comments', 'details', 'description'],
  status: ['status', 'state', 'cheque status'],
}

export function normHeader(s: string): string {
  return s.toLowerCase().replace(/[_:]/g, ' ').replace(/\s+/g, ' ').trim()
}

/** Score of one header for one field: exact phrase 100+, containment by phrase length, else 0. */
function score(header: string, field: Field): number {
  const h = normHeader(header)
  if (!h) return 0
  let best = 0
  for (const syn of SYNONYMS[field]) {
    if (h === syn) best = Math.max(best, 100 + syn.length)
    else if (new RegExp(`(^|[^a-z])${syn.replace(/[.*+?^${}()|[\]\\/#]/g, '\\$&')}($|[^a-z])`).test(h)) {
      best = Math.max(best, syn.length)
    }
  }
  return best
}

/** Greedy best-first assignment: each field gets at most one column, each column one field. */
export function autoMap(headers: string[]): Mapping {
  const pairs: { field: Field; col: number; s: number }[] = []
  headers.forEach((h, col) => {
    for (const f of FIELDS) {
      const s = score(h, f.key)
      if (s > 0) pairs.push({ field: f.key, col, s })
    }
  })
  pairs.sort((a, b) => b.s - a.s || a.col - b.col)
  const mapping: Mapping = {}
  const usedCols = new Set<number>()
  for (const p of pairs) {
    if (mapping[p.field] !== undefined || usedCols.has(p.col)) continue
    mapping[p.field] = p.col
    usedCols.add(p.col)
  }
  return mapping
}

/** The header row: among the first 15 rows, the one where most cells look like known headers. */
export function detectHeaderRow(rows: Cell[][]): number {
  let bestRow = 0
  let bestHits = -1
  rows.slice(0, 15).forEach((cells, i) => {
    const texts = cells.filter((c) => typeof c === 'string' && !isBlank(c)).map(cellText)
    const hits = Object.keys(autoMap(texts)).length
    if (hits > bestHits) {
      bestHits = hits
      bestRow = i
    }
  })
  return bestRow
}

/** Required fields with no column. */
export function missingRequired(m: Mapping): FieldInfo[] {
  return FIELDS.filter((f) => f.required && m[f.key] === undefined)
}

// ---------- remembered mapping (localStorage) ----------

const STORE_KEY = 'ct.import.mapping.v1'

type Remembered = Record<string, Field>

function readStore(): Remembered {
  try {
    const raw = localStorage.getItem(STORE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : {}
    return parsed && typeof parsed === 'object' ? (parsed as Remembered) : {}
  } catch {
    return {}
  }
}

/** Saves header text -> field for every mapped column, so the same sheet maps itself next time. */
export function rememberMapping(headers: string[], m: Mapping): void {
  const store = readStore()
  // A header the admin unmapped is forgotten, so it is not re-applied next time.
  headers.forEach((h) => delete store[normHeader(h)])
  for (const f of FIELDS) {
    const col = m[f.key]
    if (col !== undefined && headers[col]) store[normHeader(headers[col])] = f.key
  }
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(store))
  } catch {
    // storage unavailable: the mapping just is not remembered
  }
}

/** Auto-map, then let remembered header names override. Returns the mapping and whether memory was used. */
export function initialMapping(headers: string[]): { mapping: Mapping; remembered: boolean } {
  const store = readStore()
  const mapping = autoMap(headers)
  let remembered = false
  headers.forEach((h, col) => {
    const f = store[normHeader(h)]
    if (!f) return
    for (const k of Object.keys(mapping) as Field[]) if (mapping[k] === col) delete mapping[k]
    mapping[f] = col
    remembered = true
  })
  return { mapping, remembered }
}

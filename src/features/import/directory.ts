/**
 * "Parties" and "Banks" sheets: update a party's phone and address, or a bank's colour, from
 * Excel. They are previewed and confirmed apart from the cheque rows. Writes go through the
 * existing addParty / updateParty / addBank / updateBank (no new RPC).
 *
 * A blank cell means "leave as it is": the import never clears a phone, address or colour.
 */

import {
  addBank,
  addParty,
  listBanks,
  listParties,
  normaliseName,
  updateBank,
  updateParty,
  type Bank,
  type BankKind,
  type Party,
} from '../../data/chequeRepo'
import { BANK_PALETTE, bankColor } from '../../lib/bankColors'
import { bankKey, cellText, guessBankKind, isBlank, type Cell } from './cells'
import { autoMap, normHeader } from './mapping'

export type SheetKind = 'cheques' | 'parties' | 'banks'
export type DirKind = 'new' | 'update' | 'same' | 'dup' | 'error'

export interface DirChange {
  field: 'phone' | 'address' | 'color' | 'kind'
  label: string
  from: string
  to: string
}

export interface DirRow {
  line: number
  kind: DirKind
  name: string
  /** For a new party/bank, what it is created with. */
  values: { phone?: string; address?: string; color?: string; kind?: BankKind }
  changes: DirChange[]
  reasons: string[]
  /** Notes that do not stop the row, e.g. a colour moved to the nearest palette colour. */
  notes: string[]
  existingId?: string
  dupOf?: number
}

export interface DirPreview {
  sheetKind: 'parties' | 'banks'
  sheetName: string
  /** Column index per field; -1 when the column is not in the sheet. */
  columns: Record<string, number>
  rows: DirRow[]
  counts: Record<DirKind, number>
}

const PHONE = ['phone', 'phone no', 'phone number', 'mobile', 'mobile no', 'mobile number', 'contact', 'contact no', 'cell', 'tel', 'telephone']
const ADDRESS = ['address', 'location', 'place', 'city', 'area', 'addr']
const COLOR = ['colour', 'color', 'bank colour', 'bank color', 'tint']
const KIND_H = ['type', 'kind', 'bank or saccos', 'bank/saccos']
const PARTY_NAME = ['party', 'party name', 'name', 'customer', 'customer name', 'client', 'client name']
const BANK_NAME = ['bank', 'bank name', 'name', 'saccos', 'bank / saccos', 'bank/saccos']

function findCol(headers: string[], syns: string[]): number {
  const h = headers.map(normHeader)
  const exact = h.findIndex((x) => syns.includes(x))
  if (exact >= 0) return exact
  return h.findIndex((x) => syns.some((s) => x.split(' ').includes(s)))
}

/**
 * What a sheet holds. A sheet with an amount column is a cheque sheet. Otherwise a colour column
 * (or a sheet named like "Banks") makes it a bank sheet, and a phone or address column (or a sheet
 * named like "Parties") a party sheet. Anything else is treated as cheques, as before.
 */
export function classifySheet(name: string, headers: string[]): SheetKind {
  if (autoMap(headers).amount !== undefined) return 'cheques'
  const n = normHeader(name)
  if (findCol(headers, COLOR) >= 0 || /\b(banks?|saccos)\b/.test(n)) return 'banks'
  if (findCol(headers, PHONE) >= 0 || findCol(headers, ADDRESS) >= 0 || /\b(part(y|ies)|customers?|clients?)\b/.test(n)) return 'parties'
  return 'cheques'
}

// ---------- colours ----------

/** Plain colour names, each mapped to the palette colour that reads closest. */
const COLOR_NAMES: Record<string, string> = {
  green: '#174d3c',
  'dark green': '#174d3c',
  blue: '#1f5f8b',
  red: '#8a3b2e',
  maroon: '#8a3b2e',
  purple: '#6b3fa0',
  violet: '#6b3fa0',
  gold: '#8a5a00',
  yellow: '#8a5a00',
  mustard: '#8a5a00',
  teal: '#0f6a6a',
  cyan: '#0f6a6a',
  pink: '#a3325c',
  rose: '#a3325c',
  olive: '#3f5a1c',
  'light green': '#3f5a1c',
  indigo: '#454c9a',
  navy: '#454c9a',
  brown: '#7a4a2a',
  magenta: '#8b2f7a',
  orange: '#9c4400',
}

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function nearestPalette(hex: string): string {
  const [r, g, b] = rgb(hex)
  let best: string = BANK_PALETTE[0]
  let bestD = Infinity
  for (const c of BANK_PALETTE) {
    const [r2, g2, b2] = rgb(c)
    const d = (r - r2) ** 2 + (g - g2) ** 2 + (b - b2) ** 2
    if (d < bestD) {
      bestD = d
      best = c
    }
  }
  return best
}

/**
 * A colour cell: "#1f5f8b", "1F5F8B", "blue", or a palette number 1-12. The app only uses its
 * own palette (every colour stays readable on the cheque), so another hex moves to the nearest.
 */
export function parseBankColor(c: Cell): { ok: true; value: string; note?: string } | { ok: false; error: string } {
  const t = cellText(c).trim().toLowerCase()
  if (/^\d{1,2}$/.test(t)) {
    const i = Number(t)
    if (i >= 1 && i <= BANK_PALETTE.length) return { ok: true, value: BANK_PALETTE[i - 1] }
    return { ok: false, error: `colour number ${t} is not 1-${BANK_PALETTE.length}` }
  }
  if (COLOR_NAMES[t]) return { ok: true, value: COLOR_NAMES[t] }
  const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/.exec(t)
  if (!m) return { ok: false, error: `colour "${cellText(c).trim()}" is not a colour name or #rrggbb` }
  const hex = '#' + (m[1].length === 3 ? m[1].replace(/./g, (x) => x + x) : m[1])
  if ((BANK_PALETTE as readonly string[]).includes(hex)) return { ok: true, value: hex }
  const near = nearestPalette(hex)
  return { ok: true, value: near, note: `colour ${hex} moved to the nearest app colour ${near}` }
}

function parseKind(c: Cell): BankKind | null {
  const t = cellText(c).trim().toLowerCase()
  if (!t) return null
  if (/saccos|sahakari|co-?op/.test(t)) return 'saccos'
  if (/bank/.test(t)) return 'bank'
  return null
}

// ---------- preview ----------

const clean = (c: Cell) => cellText(c).trim().replace(/\s+/g, ' ')

export function buildDirectoryPreview(
  sheetKind: 'parties' | 'banks',
  sheetName: string,
  headers: string[],
  rows: { line: number; cells: Cell[] }[],
  ctx: { parties: Party[]; banks: Bank[] },
): DirPreview {
  const isParty = sheetKind === 'parties'
  const columns: Record<string, number> = isParty
    ? { name: findCol(headers, PARTY_NAME), phone: findCol(headers, PHONE), address: findCol(headers, ADDRESS) }
    : { name: findCol(headers, BANK_NAME), color: findCol(headers, COLOR), kind: findCol(headers, KIND_H) }
  if (columns.name < 0) columns.name = 0

  const seen = new Map<string, number>()
  const out: DirRow[] = []
  for (const r of rows) {
    const get = (f: string) => (columns[f] >= 0 ? r.cells[columns[f]] ?? null : null)
    const name = clean(get('name'))
    const row: DirRow = { line: r.line, kind: 'same', name, values: {}, changes: [], reasons: [], notes: [] }
    out.push(row)
    if (!name) {
      row.kind = 'error'
      row.reasons.push('name is empty')
      continue
    }
    const key = isParty ? normaliseName(name) : bankKey(name)
    if (seen.has(key)) {
      row.kind = 'dup'
      row.dupOf = seen.get(key)
      continue
    }
    seen.set(key, r.line)

    if (isParty) {
      const phone = isBlank(get('phone')) ? undefined : clean(get('phone'))
      const address = isBlank(get('address')) ? undefined : clean(get('address'))
      const p = ctx.parties.find((x) => normaliseName(x.name) === key)
      row.values = { phone, address }
      if (!p) {
        row.kind = 'new'
        continue
      }
      row.existingId = p.id
      if (phone !== undefined && phone !== (p.phone ?? '')) row.changes.push({ field: 'phone', label: 'Phone', from: p.phone ?? '', to: phone })
      if (address !== undefined && address !== (p.address ?? '')) row.changes.push({ field: 'address', label: 'Address', from: p.address ?? '', to: address })
    } else {
      let color: string | undefined
      if (!isBlank(get('color'))) {
        const c = parseBankColor(get('color'))
        if (!c.ok) {
          row.kind = 'error'
          row.reasons.push(c.error)
          continue
        }
        color = c.value
        if (c.note) row.notes.push(c.note)
      }
      const kindCell = get('kind')
      const kind = parseKind(kindCell)
      if (!isBlank(kindCell) && !kind) row.notes.push(`type "${clean(kindCell)}" not read; use Bank or SACCOS`)
      const b = ctx.banks.find((x) => bankKey(x.name) === key)
      row.values = { color, kind: kind ?? undefined }
      if (!b) {
        row.kind = 'new'
        row.values.kind = kind ?? guessBankKind(name)
        continue
      }
      row.existingId = b.id
      const cur = bankColor(b.name, b.color)
      if (color && color !== cur) row.changes.push({ field: 'color', label: 'Colour', from: cur, to: color })
      if (kind && kind !== b.kind) row.changes.push({ field: 'kind', label: 'Type', from: b.kind ?? '', to: kind })
    }
    row.kind = row.changes.length > 0 ? 'update' : 'same'
  }
  const counts: Record<DirKind, number> = { new: 0, update: 0, same: 0, dup: 0, error: 0 }
  for (const r of out) counts[r.kind]++
  return { sheetKind, sheetName, columns, rows: out, counts }
}

// ---------- write ----------

export type DirOutcome = 'created' | 'updated' | 'failed'

export interface DirResult {
  line: number
  name: string
  outcome: DirOutcome
  message: string
}

/** Rows that will be written: new ones and ones with changes. Repeated, same and unreadable rows are left out. */
export function dirRowsToWrite(p: DirPreview): DirRow[] {
  return p.rows.filter((r) => r.kind === 'new' || r.kind === 'update')
}

export async function runDirectoryImport(
  p: DirPreview,
  onProgress: (done: number, total: number) => void = () => {},
): Promise<DirResult[]> {
  const writes = dirRowsToWrite(p)
  const results: DirResult[] = []
  let done = 0
  for (const r of writes) {
    try {
      if (p.sheetKind === 'parties') {
        if (r.kind === 'new') {
          await addParty({ name: r.name, phone: r.values.phone, address: r.values.address })
          results.push({ line: r.line, name: r.name, outcome: 'created', message: 'party added' })
        } else {
          const patch: { phone?: string; address?: string } = {}
          for (const c of r.changes) if (c.field === 'phone' || c.field === 'address') patch[c.field] = c.to
          await updateParty(r.existingId!, patch)
          results.push({ line: r.line, name: r.name, outcome: 'updated', message: r.changes.map((c) => c.label.toLowerCase()).join(' and ') + ' updated' })
        }
      } else {
        if (r.kind === 'new') {
          await addBank({ name: r.name, kind: r.values.kind ?? guessBankKind(r.name) })
          if (r.values.color) {
            const b = (await listBanks(true)).find((x) => bankKey(x.name) === bankKey(r.name))
            if (b) await updateBank(b.id, { color: r.values.color })
          }
          results.push({ line: r.line, name: r.name, outcome: 'created', message: 'bank added' })
        } else {
          const patch: { color?: string; kind?: BankKind } = {}
          for (const c of r.changes) {
            if (c.field === 'color') patch.color = c.to
            if (c.field === 'kind') patch.kind = c.to as BankKind
          }
          await updateBank(r.existingId!, patch)
          results.push({ line: r.line, name: r.name, outcome: 'updated', message: r.changes.map((c) => c.label.toLowerCase()).join(' and ') + ' updated' })
        }
      }
    } catch (e) {
      results.push({ line: r.line, name: r.name, outcome: 'failed', message: e instanceof Error ? e.message : String(e) })
    }
    onProgress(++done, writes.length)
  }
  return results
}

/** Fresh lists after a directory import, so the cheque preview sees new parties and banks. */
export async function reloadDirectory(): Promise<{ parties: Party[]; banks: Bank[] }> {
  const [parties, banks] = await Promise.all([listParties(), listBanks(true)])
  return { parties, banks }
}

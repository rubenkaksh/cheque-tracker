/**
 * Builds the import preview: every sheet row becomes new, a match of an existing cheque,
 * a duplicate within the file, or unreadable (with its reason). Pure: no I/O.
 */

import { normaliseName, type Agent, type Bank, type Cheque, type Party } from '../../data/chequeRepo'
import { labelFor, type ChequeStatus } from '../../data/transitions'
import { formatAdAsBs } from '../../lib/bsdate'
import { formatNpr } from '../../lib/money'
import {
  normaliseChequeNo,
  addMonthsIso,
  bankKey,
  cellText,
  chequeKey,
  IMPORTABLE_STATUSES,
  isBlank,
  parseAmount,
  parseChequeNo,
  parseDate,
  parseStatus,
  type Calendar,
  type Cell,
} from './cells'
import type { Field, Mapping } from './mapping'
import type { SheetRow } from './readWorkbook'

export type RowKind = 'new' | 'match' | 'dup' | 'error'

export interface ParsedRow {
  party: string
  partyExists: boolean
  bank: string
  bankExists: boolean
  chequeNo: string
  chequeNoNorm: string
  /** true: the sheet had no cheque number and chequeNo is a generated dummy-xxxxxx. */
  placeholderNo: boolean
  amountPaisa: bigint
  receivedDate: string
  /** True when the sheet gave no received date and the import day is used. */
  receivedDefaulted: boolean
  maturityDate: string
  agent?: string
  agentId?: string
  note?: string
  /** Status from the sheet, if it has one. */
  sheetStatus?: ChequeStatus
  /** Status a new cheque is created with. */
  status: ChequeStatus
}

export type ChangeField = 'party' | 'amount' | 'receivedDate' | 'maturityDate' | 'agent' | 'note' | 'status'

export interface FieldChange {
  field: ChangeField
  label: string
  from: string
  to: string
  /** false: shown for information only (status moves go through the board). */
  applies: boolean
}

export interface PreviewRow {
  line: number
  kind: RowKind
  /** Unreadable rows: why, in plain words. */
  reasons: string[]
  data?: ParsedRow
  /** Matches: the cheque already in the app. */
  existing?: Cheque
  changes: FieldChange[]
  /** Matches: false when the existing cheque is in a final status (update_cheque refuses those). */
  canUpdate: boolean
  updateBlockedReason?: string
  /** Duplicates: the sheet row this one repeats. */
  dupOf?: number
  /** Amount when readable, for totals even on rows that are not imported. */
  amountPaisa?: bigint
  /** Display text of the key cells, also for unreadable rows. */
  display: { party: string; bank: string; chequeNo: string; amount: string }
}

export interface Unknown {
  key: string
  name: string
  lines: number[]
}

export interface GroupTotal {
  count: number
  paisa: bigint
}

export interface Preview {
  rows: PreviewRow[]
  totals: Record<RowKind, GroupTotal> & { changed: GroupTotal; unchanged: GroupTotal }
  unknownBanks: Unknown[]
  unknownParties: Unknown[]
  unknownAgents: Unknown[]
  /** How many date cells were read as BS and as AD, per date column. */
  calendars: Record<'receivedDate' | 'maturityDate', Record<Calendar, number>>
  receivedDefaulted: number
}

export interface PreviewContext {
  cheques: Cheque[]
  banks: Bank[]
  parties: Party[]
  /** Active agents. */
  agents: Agent[]
  /** AD ISO, Kathmandu. */
  today: string
}

export interface PreviewChoices {
  /** bankKey()s of unknown banks the admin chose NOT to create. */
  skipBanks?: Set<string>
  /** normaliseName()s of unknown parties the admin chose NOT to create. */
  skipParties?: Set<string>
}

const FINAL_STATUSES: ChequeStatus[] = ['cleared', 'closed_full_cash', 'replaced', 'party_flagged']

function addUnknown(list: Map<string, Unknown>, key: string, name: string, line: number) {
  const u = list.get(key)
  if (u) u.lines.push(line)
  else list.set(key, { key, name, lines: [line] })
}

function emptyTotal(): GroupTotal {
  return { count: 0, paisa: 0n }
}

/**
 * Cheque number for a sheet row that has none: "dummy-" plus 6 characters derived from bank, party,
 * amount and maturity, so the same row always gets the same number and a re-import matches it.
 * Stored as DUMMYXXXXXX (create_cheque strips the dash); the real number can be typed in later.
 */
export function placeholderChequeNo(bank: string, party: string, amountPaisa: bigint, maturityIso: string): string {
  const text = `${bankKey(bank)}|${normaliseName(party)}|${amountPaisa}|${maturityIso}`
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return `dummy-${h.toString(36).padStart(7, '0').slice(-6)}`
}

export function isPlaceholderNo(chequeNoNorm: string): boolean {
  return /^DUMMY[A-Z0-9]{6}$/.test(chequeNoNorm)
}

export function matchKey(bankName: string, chequeNoNorm: string): string {
  return `${bankKey(bankName)}|${chequeKey(chequeNoNorm)}`
}

export function buildPreview(
  sheetRows: SheetRow[],
  mapping: Mapping,
  ctx: PreviewContext,
  choices: PreviewChoices = {},
): Preview {
  const skipBanks = choices.skipBanks ?? new Set<string>()
  const skipParties = choices.skipParties ?? new Set<string>()

  const banksByKey = new Map(ctx.banks.map((b) => [bankKey(b.name), b]))
  const partiesByKey = new Map(ctx.parties.map((p) => [normaliseName(p.name), p]))
  const agentsByKey = new Map(ctx.agents.map((a) => [normaliseName(a.name), a]))
  const existingByKey = new Map<string, Cheque>()
  for (const c of ctx.cheques) {
    if (c.status === 'replaced') continue
    existingByKey.set(matchKey(c.bank, c.chequeNoNorm), c)
  }

  const unknownBanks = new Map<string, Unknown>()
  const unknownParties = new Map<string, Unknown>()
  const unknownAgents = new Map<string, Unknown>()
  const calendars: Preview['calendars'] = {
    receivedDate: { BS: 0, AD: 0 },
    maturityDate: { BS: 0, AD: 0 },
  }
  let receivedDefaulted = 0
  const seen = new Map<string, number>()
  const rows: PreviewRow[] = []

  for (const sr of sheetRows) {
    const get = (f: Field): Cell => {
      const col = mapping[f]
      return col === undefined ? null : (sr.cells[col] ?? null)
    }
    const reasons: string[] = []
    const display = {
      party: cellText(get('party')),
      bank: cellText(get('bank')),
      chequeNo: cellText(get('chequeNo')),
      amount: '',
    }

    // Cheque number. A sheet without one gets a placeholder below (dummy-xxxxxx).
    const noBlank = isBlank(get('chequeNo'))
    const no = noBlank ? null : parseChequeNo(get('chequeNo'))
    if (no && !no.ok) reasons.push(no.reason)

    // Bank
    let bankName = ''
    let bankExists = false
    if (isBlank(get('bank'))) reasons.push('bank is empty')
    else {
      const typed = cellText(get('bank'))
      const known = banksByKey.get(bankKey(typed))
      bankName = known?.name ?? typed.replace(/\s+/g, ' ')
      bankExists = !!known
      if (!known) {
        addUnknown(unknownBanks, bankKey(typed), bankName, sr.line)
        if (skipBanks.has(bankKey(typed))) reasons.push(`bank "${bankName}" is not in the app and will not be created`)
      }
    }

    // Party
    let partyName = ''
    let partyExists = false
    const typedParty = cellText(get('party')).replace(/\s+/g, ' ')
    if (!typedParty) reasons.push('party is empty')
    else if (typedParty.length < 2 || typedParty.length > 120) reasons.push('party name must be 2-120 characters')
    else {
      const known = partiesByKey.get(normaliseName(typedParty))
      partyName = known?.name ?? typedParty
      partyExists = !!known
      if (!known) {
        addUnknown(unknownParties, normaliseName(typedParty), typedParty, sr.line)
        if (skipParties.has(normaliseName(typedParty))) reasons.push(`party "${typedParty}" is not in the app and will not be created`)
      }
    }

    // Amount
    const amount = parseAmount(get('amount'))
    if (!amount.ok) reasons.push(amount.reason)
    else display.amount = formatNpr(Number(amount.value))
    if (!display.amount) display.amount = cellText(get('amount'))

    // Dates
    const mat = parseDate(get('maturityDate'))
    if (!mat.ok) reasons.push(`maturity ${mat.reason}`)
    else calendars.maturityDate[mat.value.cal]++
    let receivedDate = ctx.today
    let defaulted = false
    if (isBlank(get('receivedDate'))) {
      defaulted = true
    } else {
      const rec = parseDate(get('receivedDate'))
      if (!rec.ok) reasons.push(`received ${rec.reason}`)
      else {
        calendars.receivedDate[rec.value.cal]++
        receivedDate = rec.value.ad
      }
    }

    // Agent
    let agentName: string | undefined
    let agentId: string | undefined
    if (!isBlank(get('agent'))) {
      const typed = cellText(get('agent')).replace(/\s+/g, ' ')
      const known = agentsByKey.get(normaliseName(typed))
      if (known) {
        agentName = known.name
        agentId = known.id
      } else {
        agentName = typed
        addUnknown(unknownAgents, normaliseName(typed), typed, sr.line)
        reasons.push(`agent "${typed}" is not an active agent in the app`)
      }
    }

    // Remarks
    const note = isBlank(get('note')) ? undefined : cellText(get('note'))
    if (note && note.length > 500) reasons.push('remarks are longer than 500 characters')

    // Status (sheet value; validated below only for new cheques)
    let sheetStatus: ChequeStatus | undefined
    if (!isBlank(get('status'))) {
      const st = parseStatus(get('status'))
      if (!st.ok) reasons.push(st.reason)
      else sheetStatus = st.value
    }

    const base = {
      line: sr.line,
      changes: [] as FieldChange[],
      canUpdate: false,
      display,
      amountPaisa: amount.ok ? amount.value : undefined,
    }

    if (reasons.length > 0 || (no && !no.ok) || !amount.ok || !mat.ok) {
      rows.push({ ...base, kind: 'error', reasons })
      continue
    }

    const status: ChequeStatus = sheetStatus ?? (agentId ? 'with_agent' : 'in_office')
    const raw = no?.ok ? no.value.raw : placeholderChequeNo(bankName, partyName, amount.value, mat.value.ad)
    const norm = no?.ok ? no.value.norm : normaliseChequeNo(raw)
    if (!no) display.chequeNo = raw
    const data: ParsedRow = {
      party: partyName,
      partyExists,
      bank: bankName,
      bankExists,
      chequeNo: raw,
      chequeNoNorm: norm,
      placeholderNo: !no,
      amountPaisa: amount.value,
      receivedDate,
      receivedDefaulted: defaulted,
      maturityDate: mat.value.ad,
      agent: agentName,
      agentId,
      note,
      sheetStatus,
      status,
    }

    const key = matchKey(bankName, norm)
    const firstLine = seen.get(key)
    if (firstLine !== undefined) {
      const why = no
        ? `same bank and cheque number as row ${firstLine}`
        : `same bank, party, amount and maturity as row ${firstLine} (no cheque number to tell them apart)`
      rows.push({ ...base, kind: 'dup', reasons: [why], data, dupOf: firstLine })
      continue
    }
    seen.set(key, sr.line)

    // Without a cheque number, a cheque already in the app with the same bank, party, amount and
    // maturity is taken to be this one (it may have been entered by hand with its real number).
    const existing =
      existingByKey.get(key) ??
      (no
        ? undefined
        : ctx.cheques.find(
            (c) =>
              c.status !== 'replaced' &&
              bankKey(c.bank) === bankKey(bankName) &&
              normaliseName(c.party) === normaliseName(partyName) &&
              c.amountPaisa === amount.value &&
              c.maturityDate === mat.value.ad,
          ))
    if (existing) {
      const changes = diffExisting(existing, data, {
        hasReceived: !defaulted,
        hasAgent: !isBlank(get('agent')),
        hasNote: note !== undefined,
      })
      const final = FINAL_STATUSES.includes(existing.status)
      rows.push({
        ...base,
        kind: 'match',
        reasons: [],
        data,
        existing,
        changes,
        canUpdate: !final && changes.some((c) => c.applies),
        updateBlockedReason: final ? `it is ${labelFor(existing.status)} and can no longer be edited` : undefined,
      })
      continue
    }

    // New cheque: the same checks create_cheque makes, so the import does not fail half-way.
    const newReasons: string[] = []
    if (!IMPORTABLE_STATUSES.includes(status)) {
      newReasons.push(
        `status "${labelFor(status)}" cannot be set on import: leave it blank (or In office, With agent, On hold) and move the card on the board`,
      )
    }
    if (status === 'with_agent' && !agentId) newReasons.push('status With agent needs an agent')
    if (status === 'pdc_hold' && data.maturityDate <= ctx.today) newReasons.push('On hold (PDC) needs a maturity date in the future')
    if (data.receivedDate > ctx.today) newReasons.push('received date is in the future')
    if (data.maturityDate > addMonthsIso(data.receivedDate, 12)) newReasons.push('maturity date is more than 12 months after the received date')
    // create_cheque's soft duplicate check: refuse here rather than fail during the import.
    const twin = ctx.cheques.find(
      (c) =>
        c.status !== 'replaced' &&
        normaliseName(c.party) === normaliseName(data.party) &&
        c.amountPaisa === data.amountPaisa &&
        c.maturityDate === data.maturityDate,
    )
    if (twin) {
      newReasons.push(
        `${twin.party} already has a cheque of ${formatNpr(Number(twin.amountPaisa))} maturing the same day (${twin.bank} ${twin.chequeNoNorm}): add this one by hand if it is really another cheque`,
      )
    }
    if (newReasons.length > 0) {
      rows.push({ ...base, kind: 'error', reasons: newReasons })
      continue
    }
    if (defaulted) receivedDefaulted++
    rows.push({ ...base, kind: 'new', reasons: [], data })
  }

  const totals: Preview['totals'] = {
    new: emptyTotal(),
    match: emptyTotal(),
    dup: emptyTotal(),
    error: emptyTotal(),
    changed: emptyTotal(),
    unchanged: emptyTotal(),
  }
  for (const r of rows) {
    const add = (t: GroupTotal) => {
      t.count++
      t.paisa += r.amountPaisa ?? 0n
    }
    add(totals[r.kind])
    if (r.kind === 'match') add(r.changes.some((c) => c.applies) ? totals.changed : totals.unchanged)
  }

  // Unknown names only matter for rows that would be written.
  const writes = new Set(rows.filter((r) => r.kind === 'new' || r.kind === 'match').map((r) => r.line))
  const relevant = (m: Map<string, Unknown>, keepAll = false) =>
    [...m.values()].filter((u) => keepAll || u.lines.some((l) => writes.has(l) || isSkipped(u.key)))
  const isSkipped = (k: string) => skipBanks.has(k) || skipParties.has(k)

  return {
    rows,
    totals,
    unknownBanks: relevant(unknownBanks),
    unknownParties: relevant(unknownParties),
    unknownAgents: relevant(unknownAgents, true),
    calendars,
    receivedDefaulted,
  }
}

function diffExisting(
  c: Cheque,
  d: ParsedRow,
  has: { hasReceived: boolean; hasAgent: boolean; hasNote: boolean },
): FieldChange[] {
  const out: FieldChange[] = []
  if (normaliseName(c.party) !== normaliseName(d.party)) {
    out.push({ field: 'party', label: 'Party', from: c.party, to: d.party, applies: true })
  }
  if (c.amountPaisa !== d.amountPaisa) {
    out.push({ field: 'amount', label: 'Amount', from: formatNpr(Number(c.amountPaisa)), to: formatNpr(Number(d.amountPaisa)), applies: true })
  }
  if (has.hasReceived && c.receivedDate !== d.receivedDate) {
    out.push({ field: 'receivedDate', label: 'Received', from: formatAdAsBs(c.receivedDate), to: formatAdAsBs(d.receivedDate), applies: true })
  }
  if (c.maturityDate !== d.maturityDate) {
    out.push({ field: 'maturityDate', label: 'Maturity', from: formatAdAsBs(c.maturityDate), to: formatAdAsBs(d.maturityDate), applies: true })
  }
  if (has.hasAgent && d.agentId && c.agentId !== d.agentId) {
    out.push({ field: 'agent', label: 'Agent', from: c.agent ?? 'none', to: d.agent ?? '', applies: true })
  }
  if (has.hasNote && (c.note ?? '') !== (d.note ?? '')) {
    out.push({ field: 'note', label: 'Remarks', from: c.note || 'none', to: d.note ?? '', applies: true })
  }
  if (d.sheetStatus && d.sheetStatus !== c.status) {
    out.push({ field: 'status', label: 'Status', from: labelFor(c.status), to: labelFor(d.sheetStatus), applies: false })
  }
  return out
}

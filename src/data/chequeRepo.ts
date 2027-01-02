/** Supabase-backed cheque repository. Status changes only go through the transition_cheque RPC. */

import { getSupabase } from '../lib/supabase'
import { agentDrawingOn, type ChequeStatus, type HistoryStatus } from './transitions'

export interface Cheque {
  id: string
  bank: string
  /** The bank's colour (#rrggbb); tints only the bank name on the card. */
  bankColor?: string
  /** The bank's kind; picks the bank / SACCOS icon. */
  bankKind?: BankKind
  party: string
  chequeNoNorm: string
  amountPaisa: bigint
  /** Net payments so far (cash_receipts, reversals included); unset when nothing is paid. */
  receivedPaisa?: bigint
  receivedDate: string
  maturityDate: string
  /** The date written on the cheque, once a follow up has moved maturityDate (0018). */
  originalMaturityDate?: string
  status: ChequeStatus
  agent?: string
  agentId?: string
  note?: string
  /** Follow-up date (AD ISO), set on bounce / partial cash / by a remark. */
  nextActionDate?: string
  version: number
}

/** A follow-up remark (cheque_events row with payload kind = remark). */
export interface Remark {
  id: string
  at: string
  note: string
  author?: string
  nextActionDate?: string
}

/** Optional extras for a status move: a note on the event, and the follow-up date for a bounce. */
export interface MoveOpts {
  note?: string
  nextActionDate?: string
}

/** What a cheque_events row records, for the History list. */
export type EventKind = 'move' | 'remark' | 'edited' | 'deleted' | 'receipt' | 'receipt_reversed' | 'returned' | 'postponed'

/** One cheque_events row (append-only history). */
export interface ChequeEvent {
  id: string
  at: string
  kind: EventKind
  /** Status before; null on the first event of a cheque. Old events may name a removed status. */
  from: HistoryStatus | null
  to: HistoryStatus
  note: string
  /** Who did it; undefined for system moves, 'Office' when the profile is not visible to the caller. */
  actor?: string
  /** Names of the fields an edit changed (kind 'edited'). */
  fields?: string[]
  /** The cheque date before and after (kind 'postponed'). */
  dates?: { from: string; to: string }
}

export type BankKind = 'bank' | 'saccos'

export interface Bank {
  id: string
  name: string
  kind?: BankKind | null
  active?: boolean
  color?: string | null
}

export interface Party {
  id: string
  name: string
  phone?: string | null
  address?: string | null
}

export interface NewBank {
  name: string
  kind: BankKind
}

export interface NewParty {
  name: string
  phone?: string
  address?: string
}

/** Same normalisation as parties.name_norm: trim, collapse whitespace, lowercase. */
export function normaliseName(s: string): string {
  return s.trim().replace(/\s+/g, ' ').toLowerCase()
}

export interface Agent {
  id: string
  name: string
  active?: boolean
}

/** Editable cheque fields (update_cheque whitelist). null clears agentId / note. */
export interface ChequePatch {
  chequeNo?: string
  amountPaisa?: bigint
  bankId?: string
  partyId?: string
  receivedDate?: string
  maturityDate?: string
  agentId?: string | null
  note?: string | null
}

export interface BankPatch {
  name?: string
  kind?: BankKind
  active?: boolean
  color?: string
}

export interface PartyPatch {
  name?: string
  phone?: string | null
  address?: string | null
}

export interface NewAgent {
  email: string
  password: string
  fullName: string
  role?: 'agent' | 'admin'
}

export interface CreatedAgent {
  id: string
  email: string
  role: 'agent' | 'admin'
}

export interface NewCheque {
  bankId: string
  party: string
  chequeNo: string
  amountPaisa: bigint
  receivedDate: string
  maturityDate: string
  status: ChequeStatus
  agentId?: string | null
  note?: string
}

export type ReceiptMethod = 'cash' | 'bank_transfer'

export interface NewReceipt {
  chequeId: string
  amountPaisa: bigint
  method: ReceiptMethod
  receivedOn: string
  note?: string
  collectedBy?: string
}

/** One cash_receipts row. A reversal is a negative row pointing at the wrong payment (0019). */
export interface Receipt {
  id: string
  amountPaisa: bigint
  method: ReceiptMethod
  receivedOn: string
  note: string
  reversesId?: string
  /** Who recorded it; 'Office' when the profile is not visible to the caller. */
  actor?: string
}

/** A receipt on the selected Nepal business date. */
export interface Collection {
  id: string
  chequeId: string
  amountPaisa: bigint
  collectorId?: string
  recordedBy?: string
  reversesId?: string
}

/** Part paid now, the balance on a new cheque. */
export interface PartPaidNewCheque {
  chequeId: string
  version: number
  /** Paid now; 0 is allowed only on a part-paid cheque. */
  amountPaisa: bigint
  method: ReceiptMethod
  receivedOn: string
  newChequeNo: string
  newMaturityDate: string
  /** Defaults to the old cheque's bank. */
  newBankId?: string
  note?: string
}

/** One row of the allowed_transitions table (the DB is the source of truth). */
export interface AllowedTransition {
  from: ChequeStatus
  to: ChequeStatus
  role: 'admin' | 'agent'
}

export interface ChequeRepo {
  listCheques(): Promise<Cheque[]>
  listCollections(date: string): Promise<Collection[]>
  updateAgent(id: string, name: string): Promise<void>
  addCheque(input: NewCheque): Promise<void>
  /** Admin only, audited: set any non-money status (T365). Needs a reason. */
  unflagHandover(id: string, version: number, agentId: string, reason: string): Promise<void>
  adminResetStatus(id: string, toStatus: ChequeStatus, version: number, reason: string): Promise<void>
  transitionCheque(id: string, toStatus: ChequeStatus, version: number, opts?: MoveOpts): Promise<void>
  /**
   * Calls the move_cheque_path RPC: walks allowed_transitions from the cheque's current status to
   * toStatus (more than one hop is fine), one logged event per hop, all or nothing.
   */
  moveChequePath(id: string, toStatus: ChequeStatus, version: number, opts?: MoveOpts): Promise<void>
  /** Every cheque_events row of one cheque, newest first (moves, remarks, edits, delete). */
  listEvents(chequeId: string): Promise<ChequeEvent[]>
  /** Active banks only, unless includeInactive is true. */
  listBanks(includeInactive?: boolean): Promise<Bank[]>
  /** Agents (role = agent); active ones only unless includeInactive is true. */
  listAgents(includeInactive?: boolean): Promise<Agent[]>
  listParties(): Promise<Party[]>
  addBank(input: NewBank): Promise<void>
  previewBankMerge(id: string): Promise<number>
  mergeBanks(source: string, target: string): Promise<number>
  setBankActive(id: string, active: boolean): Promise<void>
  /** Admin: deletes a bank for good. Refused while any cheque, deleted ones included, uses it. */
  deleteBank(id: string): Promise<void>
  /** Admin: deletes a party for good, same rule. Needs migration 20261203000016. */
  deleteParty(id: string): Promise<void>
  /** Throws on a duplicate (normalised) name; returns the new party id. */
  addParty(input: NewParty): Promise<string>
  /** All rows of allowed_transitions (callers filter by their role). */
  listAllowedTransitions(): Promise<AllowedTransition[]>
  /** Calls the record_receipt RPC (the only way to reach partial_cash / closed_full_cash). */
  recordReceipt(input: NewReceipt): Promise<void>
  /** Every payment and reversal of one cheque, oldest first. */
  listReceipts(chequeId: string): Promise<Receipt[]>
  /** reverse_receipt RPC (admin only, optimistic lock). Returns the new version. Needs migration 0019. */
  reverseReceipt(receiptId: string, expectedVersion: number, reason: string): Promise<number>
  /** Atomically reverse and replace a payment. Requires migration 0021. */
  correctReceipt(receiptId: string, expectedVersion: number, amountPaisa: bigint, reason: string): Promise<void>
  /** Outstanding balance in paisa from the cheque_balance view. */
  getBalance(chequeId: string): Promise<bigint>
  /** Calls the replace_cheque RPC (admin only): old cheque -> replaced, new cheque for the balance. */
  replaceCheque(id: string, version: number, newChequeNo: string, note?: string): Promise<void>
  /** return_cheque RPC: the agent gives the cheque back to the office. Needs migration 0018. */
  returnCheque(id: string, version: number, note?: string): Promise<void>
  /** postpone_cheque RPC: a New cheque gets a new date (AD ISO). Needs migration 0018. */
  postponeCheque(id: string, version: number, newDate: string, note?: string): Promise<void>
  /** part_paid_new_cheque RPC. Returns the new cheque's ref code. Needs migration 0018. */
  partPaidNewCheque(input: PartPaidNewCheque): Promise<string>
  /** Admin only: update_cheque RPC (optimistic lock). Returns the new version. */
  updateCheque(id: string, version: number, patch: ChequePatch): Promise<number>
  /** Admin only: delete_cheque RPC (soft delete, optimistic lock). */
  deleteCheque(id: string, version: number): Promise<void>
  /** Admin only: update_bank RPC. */
  updateBank(id: string, patch: BankPatch): Promise<void>
  /** Admin only: update_party RPC. */
  updateParty(id: string, patch: PartyPatch): Promise<void>
  /** Admin only: admin-create-agent edge function. The password is never returned. */
  createAgent(input: NewAgent): Promise<CreatedAgent>
  /** Admin only: set_profile_active RPC (an admin cannot deactivate themselves). */
  setAgentActive(id: string, active: boolean): Promise<void>
  /** add_remark RPC: admin on any cheque, agent on own. Optional follow-up date (AD ISO). */
  addRemark(chequeId: string, remark: string, nextActionDate?: string): Promise<void>
  /** Remarks for one cheque, newest first. */
  listRemarks(chequeId: string): Promise<Remark[]>
}

export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d + days))
  return t.toISOString().slice(0, 10)
}

/** Same day n months on, clamped to the month's end (as Postgres does with interval months). */
export function addMonths(iso: string, months: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  const end = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate()
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, end))).toISOString().slice(0, 10)
}

interface Row {
  id: string
  cheque_no_norm: string
  amount_paisa: number | string
  received_date: string
  maturity_date: string
  original_maturity_date?: string | null
  status: ChequeStatus
  note: string | null
  next_action_date: string | null
  version: number
  agent_id: string | null
  banks: { name: string; color?: string | null; kind?: BankKind | null } | null
  parties: { name: string } | null
}

function fail(error: { message: string }): never {
  const m = error.message
  if (/stale version/i.test(m)) throw new Error('This cheque was changed by someone else, reload')
  throw new Error(m)
}

/** Maps a ChequePatch to the snake_case jsonb the update_cheque RPC expects (only keys that are set). */
export function chequePatchToJson(p: ChequePatch): Record<string, unknown> {
  const o: Record<string, unknown> = {}
  if (p.chequeNo !== undefined) o.cheque_no = p.chequeNo
  if (p.amountPaisa !== undefined) o.amount_paisa = p.amountPaisa.toString()
  if (p.bankId !== undefined) o.bank_id = p.bankId
  if (p.partyId !== undefined) o.party_id = p.partyId
  if (p.receivedDate !== undefined) o.received_date = p.receivedDate
  if (p.maturityDate !== undefined) o.maturity_date = p.maturityDate
  if (p.agentId !== undefined) o.agent_id = p.agentId
  if (p.note !== undefined) o.note = p.note
  return o
}

/** Reads what kind of event a cheque_events row is from its payload / status pair (shared with the fake). */
export function eventFromRow(
  r: {
    id: number | string
    at: string
    from_status: HistoryStatus | null
    to_status: HistoryStatus
    note: string | null
    receipt_id?: string | null
    payload: Record<string, unknown> | null
  },
  actor: string | undefined,
): ChequeEvent {
  const p = r.payload
  const kind: EventKind =
    p && (p.kind === 'remark' || p.kind === 'returned' || p.kind === 'postponed' || p.kind === 'receipt_reversed')
      ? p.kind
      : p && 'deleted' in p
        ? 'deleted'
        : r.receipt_id
          ? 'receipt'
          : r.from_status === r.to_status
            ? 'edited'
            : 'move'
  const fields = kind === 'edited' && p ? Object.keys(p).filter((x) => x !== 'kind') : undefined
  return {
    id: String(r.id),
    at: r.at,
    kind,
    from: r.from_status,
    to: r.to_status,
    // return_cheque prefixes its note; the headline already says it
    note: kind === 'returned' ? (r.note ?? '').replace(/^returned: ?/, '') : (r.note ?? ''),
    actor,
    fields,
    dates: kind === 'postponed' ? { from: String(p!.from), to: String(p!.to) } : undefined,
  }
}

export const supabaseRepo: ChequeRepo = {
  async listCheques() {
    const sb = getSupabase()
    const { data, error } = await sb
      .from('cheques')
      .select(
        // original_maturity_date exists only after migration 0018: asking earlier would break the whole list
        `id, cheque_no_norm, amount_paisa, received_date, maturity_date, status, note, next_action_date, version, agent_id, banks(name, color, kind), parties(name)${agentDrawingOn() ? ', original_maturity_date' : ''}`,
      )
      .order('maturity_date', { ascending: true })
    if (error) fail(error)
    const rows = (data ?? []) as unknown as Row[]
    const agentIds = Array.from(new Set(rows.map((r) => r.agent_id).filter((x): x is string => !!x)))
    const names = new Map<string, string>()
    if (agentIds.length) {
      const { data: ps } = await sb.from('profiles').select('id, full_name').in('id', agentIds)
      for (const p of (ps ?? []) as { id: string; full_name: string }[]) names.set(p.id, p.full_name)
    }
    const paid = await sb.from('cheque_balance').select('cheque_id, received_paisa').gt('received_paisa', 0)
    if (paid.error) fail(paid.error)
    const received = new Map(
      ((paid.data ?? []) as { cheque_id: string; received_paisa: number | string }[]).map((b) => [b.cheque_id, BigInt(b.received_paisa)]),
    )
    return rows.map((r) => ({
      id: r.id,
      receivedPaisa: received.get(r.id),
      bank: r.banks?.name ?? '',
      bankColor: r.banks?.color ?? undefined,
    bankKind: r.banks?.kind ?? undefined,
      party: r.parties?.name ?? '',
      chequeNoNorm: r.cheque_no_norm,
      amountPaisa: BigInt(r.amount_paisa),
      receivedDate: r.received_date,
      maturityDate: r.maturity_date,
      originalMaturityDate: r.original_maturity_date ?? undefined,
      status: r.status,
      agent: r.agent_id ? (names.get(r.agent_id) ?? undefined) : undefined,
      agentId: r.agent_id ?? undefined,
      note: r.note ?? undefined,
      nextActionDate: r.next_action_date ?? undefined,
      version: r.version,
    }))
  },

  async addCheque(input) {
    const sb = getSupabase()
    const party = await sb.rpc('upsert_party', { name: input.party })
    if (party.error) fail(party.error)
    const { error } = await sb.rpc('create_cheque', {
      party_id: party.data,
      bank_id: input.bankId,
      cheque_no: input.chequeNo,
      amount_paisa: input.amountPaisa.toString(),
      maturity_date: input.maturityDate,
      received_date: input.receivedDate,
      initial_status: input.status,
      agent_id: input.agentId ?? null,
      note: input.note ?? null,
    })
    if (error) fail(error)
  },

  async transitionCheque(id, toStatus, version, opts) {
    const { error } = await getSupabase().rpc('transition_cheque', {
      cheque_id: id,
      to_status: toStatus,
      expected_version: version,
      note: opts?.note ?? null,
      next_action_date: opts?.nextActionDate ?? null,
    })
    if (error) fail(error)
  },

  async moveChequePath(id, toStatus, version, opts) {
    const { error } = await getSupabase().rpc('move_cheque_path', {
      cheque_id: id,
      target_status: toStatus,
      expected_version: version,
      note: opts?.note ?? null,
      next_action_date: opts?.nextActionDate ?? null,
    })
    if (error) fail(error)
  },

  async listEvents(chequeId) {
    const sb = getSupabase()
    const { data, error } = await sb
      .from('cheque_events')
      .select('id, at, from_status, to_status, note, actor_id, receipt_id, payload')
      .eq('cheque_id', chequeId)
      .order('at', { ascending: false })
      .order('id', { ascending: false })
    if (error) fail(error)
    const rows = (data ?? []) as {
      id: number | string
      at: string
      from_status: HistoryStatus | null
      to_status: HistoryStatus
      note: string | null
      actor_id: string | null
      receipt_id: string | null
      payload: Record<string, unknown> | null
    }[]
    const ids = Array.from(new Set(rows.map((r) => r.actor_id).filter((x): x is string => !!x)))
    const names = new Map<string, string>()
    if (ids.length) {
      // RLS: agents only see their own profile; other authors show as "Office".
      const { data: ps } = await sb.from('profiles').select('id, full_name').in('id', ids)
      for (const p of (ps ?? []) as { id: string; full_name: string }[]) names.set(p.id, p.full_name)
    }
    return rows.map((r) => eventFromRow(r, r.actor_id ? (names.get(r.actor_id) ?? 'Office') : undefined))
  },

  async unflagHandover(id, version, agentId, reason) {
    const { error } = await getSupabase().rpc('unflag_handover', {
      cheque_id: id, expected_version: version, agent_id: agentId, reason,
    })
    if (error) fail(error)
  },

  async adminResetStatus(id, toStatus, version, reason) {
    const { error } = await getSupabase().rpc('admin_reset_status', {
      cheque_id: id,
      expected_version: version,
      new_status: toStatus,
      reason,
    })
    if (error) fail(error)
  },

  async replaceCheque(id, version, newChequeNo, note) {
    const { error } = await getSupabase().rpc('replace_cheque', {
      cheque_id: id,
      expected_version: version,
      new_cheque_no: newChequeNo,
      note: note ?? null,
    })
    if (error) fail(error)
  },

  async returnCheque(id, version, note) {
    const { error } = await getSupabase().rpc('return_cheque', { cheque_id: id, expected_version: version, note: note ?? null })
    if (error) fail(error)
  },

  async postponeCheque(id, version, newDate, note) {
    const { error } = await getSupabase().rpc('postpone_cheque', {
      cheque_id: id,
      expected_version: version,
      new_date: newDate,
      note: note ?? null,
    })
    if (error) fail(error)
  },

  async partPaidNewCheque(i) {
    const { data, error } = await getSupabase().rpc('part_paid_new_cheque', {
      cheque_id: i.chequeId,
      expected_version: i.version,
      amount_paisa: i.amountPaisa.toString(),
      method: i.method,
      received_on: i.receivedOn,
      new_cheque_no: i.newChequeNo,
      new_maturity_date: i.newMaturityDate,
      new_bank_id: i.newBankId ?? null,
      note: i.note ?? null,
    })
    if (error) fail(error)
    return String(data)
  },

  async updateCheque(id, version, patch) {
    const { data, error } = await getSupabase().rpc('update_cheque', {
      cheque_id: id,
      expected_version: version,
      patch: chequePatchToJson(patch),
    })
    if (error) fail(error)
    return Number(data)
  },

  async deleteCheque(id, version) {
    const { error } = await getSupabase().rpc('delete_cheque', { cheque_id: id, expected_version: version })
    if (error) fail(error)
  },

  async updateBank(id, patch) {
    const { error } = await getSupabase().rpc('update_bank', { bank_id: id, patch })
    if (error) fail(error)
  },

  async updateParty(id, patch) {
    const { error } = await getSupabase().rpc('update_party', { party_id: id, patch })
    if (error) fail(error)
  },

  async createAgent(input) {
    const { data, error } = await getSupabase().functions.invoke('admin-create-agent', {
      body: {
        email: input.email,
        password: input.password,
        full_name: input.fullName,
        role: input.role ?? 'agent',
      },
    })
    if (error) {
      // FunctionsHttpError carries the Response in .context; surface the function's own message.
      const ctx = (error as { context?: { json?: () => Promise<{ error?: string }> } }).context
      let msg = error.message
      try {
        const body = await ctx?.json?.()
        if (body?.error) msg = body.error
      } catch {
        /* keep the generic message */
      }
      throw new Error(msg)
    }
    return data as CreatedAgent
  },

  async setAgentActive(id, active) {
    const { error } = await getSupabase().rpc('set_profile_active', { profile_id: id, active })
    if (error) fail(error)
  },

  async listBanks(includeInactive = false) {
    let q = getSupabase().from('banks').select('id, name, kind, active, color').order('name')
    if (!includeInactive) q = q.eq('active', true)
    const { data, error } = await q
    if (error) fail(error)
    return (data ?? []) as Bank[]
  },

  async listParties() {
    const { data, error } = await getSupabase()
      .from('parties')
      .select('id, name, phone, address')
      .order('name')
    if (error) fail(error)
    return (data ?? []) as Party[]
  },

  async addBank(input) {
    const name = input.name.trim()
    const existing = await this.listBanks(true)
    if (existing.some((b) => normaliseName(b.name) === normaliseName(name))) {
      throw new Error(`Duplicate bank: "${name}" already exists`)
    }
    const { error } = await getSupabase().from('banks').insert({ name, kind: input.kind })
    if (error) {
      if (/duplicate key/i.test(error.message)) throw new Error(`Duplicate bank: "${name}" already exists`)
      fail(error)
    }
  },

  async previewBankMerge(id) {
    const { data, error } = await getSupabase().rpc('preview_bank_merge', { source_id: id })
    if (error) fail(error)
    return Number(data)
  },

  async mergeBanks(source, target) {
    const { data, error } = await getSupabase().rpc('merge_banks', { source_id: source, target_id: target })
    if (error) fail(error)
    return Number(data)
  },

  async setBankActive(id, active) {
    const { error } = await getSupabase().from('banks').update({ active }).eq('id', id)
    if (error) fail(error)
  },

  async deleteBank(id) {
    const { data, error } = await getSupabase().from('banks').delete().eq('id', id).select('id')
    // 23503: the cheques foreign key. Deleted cheques are hidden from the app but still count.
    if (error?.code === '23503') throw new Error('Cheques, deleted ones included, still use this bank. Switch it off instead.')
    if (error) fail(error)
    // row level security turns a refused delete into "0 rows", not an error
    if (!data?.length) throw new Error('Bank was not deleted: it is gone already, or you may not delete it')
  },

  async deleteParty(id) {
    const { error } = await getSupabase().rpc('delete_party', { party_id: id })
    if (error) fail(error)
  },

  async addParty(input) {
    const name = input.name.trim()
    const existing = await this.listParties()
    if (existing.some((p) => normaliseName(p.name) === normaliseName(name))) {
      throw new Error(`Duplicate party: "${name}" already exists (names are compared ignoring case and extra spaces)`)
    }
    const { data, error } = await getSupabase().rpc('upsert_party', {
      name,
      phone: input.phone?.trim() || null,
      address: input.address?.trim() || null,
    })
    if (error) fail(error)
    return data as string
  },

  async listAllowedTransitions() {
    const { data, error } = await getSupabase()
      .from('allowed_transitions')
      .select('from_status, to_status, role')
    if (error) fail(error)
    return ((data ?? []) as { from_status: ChequeStatus; to_status: ChequeStatus; role: 'admin' | 'agent' }[]).map(
      (r) => ({ from: r.from_status, to: r.to_status, role: r.role }),
    )
  },

  async recordReceipt(input) {
    const { error } = await getSupabase().rpc('record_receipt_for_agent', {
      collector_id: input.collectedBy ?? null,
      cheque_id: input.chequeId,
      amount_paisa: input.amountPaisa.toString(),
      method: input.method,
      received_on: input.receivedOn,
      note: input.note ?? null,
    })
    if (error) fail(error)
  },

  async listCollections(date) {
    const sb = getSupabase()
    const rows: Collection[] = []
    for (let start = 0; ; start += 1000) {
      const { data, error } = await sb.from('cash_receipts')
        .select('id, cheque_id, amount_paisa, collected_by, received_by, reverses_id')
        .eq('received_on', date).order('id').range(start, start + 999)
      if (error) fail(error)
      const batch = (data ?? []) as { id: string; cheque_id: string; amount_paisa: number | string; collected_by: string | null; received_by: string | null; reverses_id: string | null }[]
      rows.push(...batch.map(r => ({ id: r.id, chequeId: r.cheque_id, amountPaisa: BigInt(r.amount_paisa), collectorId: r.collected_by ?? undefined, recordedBy: r.received_by ?? undefined, reversesId: r.reverses_id ?? undefined })))
      if (batch.length < 1000) break
    }
    return rows
  },

  async updateAgent(id, name) {
    const { error } = await getSupabase().rpc('update_agent_name', { profile_id: id, full_name: name })
    if (error) fail(error)
  },

  async listReceipts(chequeId) {
    const sb = getSupabase()
    // select('*'): also works before migration 0019 adds reverses_id and created_at
    const { data, error } = await sb.from('cash_receipts').select('*').eq('cheque_id', chequeId)
    if (error) fail(error)
    const rows = (data ?? []) as {
      id: string
      amount_paisa: number | string
      method: ReceiptMethod
      received_on: string
      received_by: string | null
      note: string | null
      reverses_id?: string | null
      created_at?: string
    }[]
    rows.sort((a, b) => a.received_on.localeCompare(b.received_on) || (a.created_at ?? '').localeCompare(b.created_at ?? ''))
    const ids = Array.from(new Set(rows.map((r) => r.received_by).filter((x): x is string => !!x)))
    const names = new Map<string, string>()
    if (ids.length) {
      // RLS: agents only see their own profile; other authors show as "Office".
      const { data: ps } = await sb.from('profiles').select('id, full_name').in('id', ids)
      for (const p of (ps ?? []) as { id: string; full_name: string }[]) names.set(p.id, p.full_name)
    }
    return rows.map((r) => ({
      id: r.id,
      amountPaisa: BigInt(r.amount_paisa),
      method: r.method,
      receivedOn: r.received_on,
      note: r.note ?? '',
      reversesId: r.reverses_id ?? undefined,
      actor: r.received_by ? (names.get(r.received_by) ?? 'Office') : undefined,
    }))
  },

  async correctReceipt(receiptId, expectedVersion, amountPaisa, reason) {
    const { error } = await getSupabase().rpc('correct_receipt', {
      receipt_id: receiptId, expected_version: expectedVersion, amount_paisa: amountPaisa.toString(), reason,
    })
    if (error) fail(error)
  },

  async reverseReceipt(receiptId, expectedVersion, reason) {
    const { data, error } = await getSupabase().rpc('reverse_receipt', {
      receipt_id: receiptId,
      expected_version: expectedVersion,
      reason,
    })
    if (error) fail(error)
    return Number(data)
  },

  async getBalance(chequeId) {
    const { data, error } = await getSupabase()
      .from('cheque_balance')
      .select('balance_paisa')
      .eq('cheque_id', chequeId)
      .maybeSingle()
    if (error) fail(error)
    return BigInt((data as { balance_paisa: number | string } | null)?.balance_paisa ?? 0)
  },

  async addRemark(chequeId, remark, nextActionDate) {
    const { error } = await getSupabase().rpc('add_remark', {
      cheque_id: chequeId,
      remark,
      next_action_date: nextActionDate ?? null,
    })
    if (error) fail(error)
  },

  async listRemarks(chequeId) {
    const sb = getSupabase()
    const { data, error } = await sb
      .from('cheque_events')
      .select('id, at, note, actor_id, payload')
      .eq('cheque_id', chequeId)
      .eq('payload->>kind', 'remark')
      .order('at', { ascending: false })
    if (error) fail(error)
    const rows = (data ?? []) as {
      id: number | string
      at: string
      note: string | null
      actor_id: string | null
      payload: { next_action_date?: string | null } | null
    }[]
    const ids = Array.from(new Set(rows.map((r) => r.actor_id).filter((x): x is string => !!x)))
    const names = new Map<string, string>()
    if (ids.length) {
      // RLS: agents only see their own profile; other authors show as "Office".
      const { data: ps } = await sb.from('profiles').select('id, full_name').in('id', ids)
      for (const p of (ps ?? []) as { id: string; full_name: string }[]) names.set(p.id, p.full_name)
    }
    return rows.map((r) => ({
      id: String(r.id),
      at: r.at,
      note: r.note ?? '',
      author: r.actor_id ? (names.get(r.actor_id) ?? 'Office') : undefined,
      nextActionDate: r.payload?.next_action_date ?? undefined,
    }))
  },

  async listAgents(includeInactive = false) {
    let q = getSupabase().from('profiles').select('id, full_name, active').eq('role', 'agent').order('full_name')
    if (!includeInactive) q = q.eq('active', true)
    const { data, error } = await q
    if (error) fail(error)
    return ((data ?? []) as { id: string; full_name: string; active: boolean | null }[]).map((p) => ({
      id: p.id,
      name: p.full_name,
      active: p.active ?? true,
    }))
  },
}

let active: ChequeRepo = supabaseRepo

/** Swap the repository (tests inject a fake). */
export function setRepo(r: ChequeRepo): void {
  active = r
}

export const listCheques = () => active.listCheques()
export const listCollections = (date: string) => active.listCollections(date)
export const updateAgent = (id: string, name: string) => active.updateAgent(id, name)
export const addCheque = (i: NewCheque) => active.addCheque(i)
export const transitionCheque = (id: string, to: ChequeStatus, version: number, opts?: MoveOpts) =>
  active.transitionCheque(id, to, version, opts)
export const moveChequePath = (id: string, to: ChequeStatus, version: number, opts?: MoveOpts) =>
  active.moveChequePath(id, to, version, opts)
export const listEvents = (chequeId: string) => active.listEvents(chequeId)
export const unflagHandover = (id: string, version: number, agentId: string, reason: string) => active.unflagHandover(id, version, agentId, reason)
export const adminResetStatus = (id: string, to: ChequeStatus, version: number, reason: string) =>
  active.adminResetStatus(id, to, version, reason)
export const listBanks = (includeInactive?: boolean) => active.listBanks(includeInactive)
export const listAgents = (includeInactive?: boolean) => active.listAgents(includeInactive)
export const listParties = () => active.listParties()
export const addBank = (i: NewBank) => active.addBank(i)
export const previewBankMerge = (id: string) => active.previewBankMerge(id)
export const mergeBanks = (source: string, target: string) => active.mergeBanks(source, target)
export const setBankActive = (id: string, a: boolean) => active.setBankActive(id, a)
export const deleteBank = (id: string) => active.deleteBank(id)
export const deleteParty = (id: string) => active.deleteParty(id)
export const addParty = (i: NewParty) => active.addParty(i)
export const listAllowedTransitions = () => active.listAllowedTransitions()
export const recordReceipt = (i: NewReceipt) => active.recordReceipt(i)
export const getBalance = (id: string) => active.getBalance(id)
export const listReceipts = (chequeId: string) => active.listReceipts(chequeId)
export const correctReceipt = (receiptId: string, expectedVersion: number, amountPaisa: bigint, reason: string) =>
  active.correctReceipt(receiptId, expectedVersion, amountPaisa, reason)
export const reverseReceipt = (receiptId: string, expectedVersion: number, reason: string) =>
  active.reverseReceipt(receiptId, expectedVersion, reason)
export const replaceCheque = (id: string, version: number, newChequeNo: string, note?: string) =>
  active.replaceCheque(id, version, newChequeNo, note)
export const returnCheque = (id: string, version: number, note?: string) => active.returnCheque(id, version, note)
export const postponeCheque = (id: string, version: number, newDate: string, note?: string) =>
  active.postponeCheque(id, version, newDate, note)
export const partPaidNewCheque = (i: PartPaidNewCheque) => active.partPaidNewCheque(i)
export const updateCheque = (id: string, version: number, patch: ChequePatch) =>
  active.updateCheque(id, version, patch)
export const deleteCheque = (id: string, version: number) => active.deleteCheque(id, version)
export const updateBank = (id: string, patch: BankPatch) => active.updateBank(id, patch)
export const updateParty = (id: string, patch: PartyPatch) => active.updateParty(id, patch)
export const createAgent = (i: NewAgent) => active.createAgent(i)
export const setAgentActive = (id: string, a: boolean) => active.setAgentActive(id, a)
export const addRemark = (chequeId: string, remark: string, nextActionDate?: string) =>
  active.addRemark(chequeId, remark, nextActionDate)
export const listRemarks = (chequeId: string) => active.listRemarks(chequeId)

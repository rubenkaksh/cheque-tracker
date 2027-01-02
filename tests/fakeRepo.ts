import { addDays, addMonths, normaliseName, type AllowedTransition, type Bank, type Agent, type Cheque, type ChequeRepo, type ChequeEvent, type Collection, type Party, type Receipt, type Remark } from '../src/data/chequeRepo'
import { ALLOWED_ROWS, multiHopPaths, transitionsFor } from '../src/data/transitions'
import { todayKathmandu } from '../src/lib/bsdate'
import { nextBankColor } from '../src/lib/bankColors'
import type { ChequeStatus } from '../src/data/transitions'

/** In-memory ChequeRepo for tests. Synthetic data only. role decides which transitions are legal. */
export function makeFakeRepo(role: 'admin' | 'agent' = 'admin'): ChequeRepo {
  const moves = transitionsFor(role)
  const today = todayKathmandu()
  const mk = (
    n: number,
    bank: string,
    party: string,
    rupees: number,
    matOffset: number,
    status: ChequeStatus,
    agent?: string,
  ): Cheque => ({
    id: `fake-${n}`,
    bank,
    party,
    chequeNoNorm: `10000${n}`,
    amountPaisa: BigInt(rupees) * 100n,
    receivedDate: addDays(today, -30),
    maturityDate: addDays(today, matOffset),
    status,
    agent,
    agentId: agent ? `agent-${agent.endsWith('A') ? 1 : 2}` : undefined,
    version: 1,
  })
  const rows: Cheque[] = [
    mk(1, 'Test Bank Himalaya', 'Test Traders Pvt', 125000, 0, 'in_office'),
    mk(2, 'Test Bank Annapurna', 'Test Mart', 48500, -3, 'with_agent', 'Test Agent A'),
    mk(3, 'Test Bank Everest', 'Test Stores', 310000, 15, 'in_office'),
    mk(4, 'Test Bank Himalaya', 'Test Enterprises', 87250, -1, 'deposited'),
    mk(5, 'Test Bank Kavre', 'Test Hardware', 22000, -12, 'bounced'),
    mk(6, 'Test Bank Annapurna', 'Test Agro', 99999, 0, 'with_agent', 'Test Agent B'),
  ]
  const banks: Bank[] = [
    { id: 'b1', name: 'Test Bank Himalaya', kind: 'bank', active: true, color: '#174d3c' },
    { id: 'b2', name: 'Test Bank Everest', kind: 'bank', active: true, color: '#1f5f8b' },
  ]
  const parties: Party[] = [
    { id: 'p1', name: 'Test Traders Pvt' },
    { id: 'p2', name: 'Test Mart' },
  ]
  const agents: Agent[] = []
  /** fromStatus = the status before the row, as the receipt's cheque_events row records it. */
  const receipts: (Receipt & { chequeId: string; fromStatus: ChequeStatus; collectorId?: string; recordedBy?: string })[] = []
  const addReceipt = (r: Omit<(typeof receipts)[number], 'id' | 'note' | 'actor'> & { note?: string }) =>
    receipts.push({ ...r, id: `rc${receipts.length + 1}`, note: r.note ?? '', actor: 'Test User' })
  const allowed: AllowedTransition[] = ALLOWED_ROWS.map((r) => ({ ...r }))
  const remarks: (Remark & { chequeId: string })[] = []
  const events: (ChequeEvent & { chequeId: string })[] = []
  const logEvent = (chequeId: string, from: ChequeStatus | null, to: ChequeStatus, note = '') =>
    events.unshift({ id: `e${events.length + 1}`, chequeId, at: new Date().toISOString(), kind: from === to ? 'edited' : 'move', from, to, note, actor: 'Test User' })
  return {
    async listCollections(date): Promise<Collection[]> {
      return receipts.filter(r => r.receivedOn === date).map(r => ({ id: r.id, chequeId: r.chequeId, amountPaisa: r.amountPaisa, collectorId: r.collectorId, recordedBy: r.recordedBy, reversesId: r.reversesId }))
    },
    async updateAgent(id, name) {
      if (role !== 'admin') throw new Error('admin only')
      if (name.trim().length < 2) throw new Error('Name must be at least 2 characters')
      const a = agents.find(x => x.id === id)
      if (!a) throw new Error('profile not found')
      a.name = name.trim()
    },
    async listAllowedTransitions() {
      return allowed.map((a) => ({ ...a }))
    },
    async getBalance(id) {
      const c = rows.find((r) => r.id === id)
      if (!c) throw new Error('cheque not found')
      return c.amountPaisa - receipts.filter((r) => r.chequeId === id).reduce((a, r) => a + r.amountPaisa, 0n)
    },
    async listReceipts(chequeId) {
      // stable sort: rows of one day stay in the order they were written
      return receipts
        .filter((r) => r.chequeId === chequeId)
        .sort((a, b) => a.receivedOn.localeCompare(b.receivedOn))
        .map(({ chequeId: _c, fromStatus: _f, ...r }) => ({ ...r }))
    },
    async correctReceipt(receiptId, version, amountPaisa, reason) {
      const original = receipts.find((r) => r.id === receiptId)
      if (!original) throw new Error('payment not found')
      const savedRows = rows.map((r) => ({ ...r }))
      const savedReceipts = [...receipts]
      const savedEvents = [...events]
      try {
        await this.reverseReceipt(receiptId, version, reason)
        await this.recordReceipt({ chequeId: original.chequeId, amountPaisa, method: original.method, receivedOn: original.receivedOn, note: reason })
      } catch (e) {
        rows.splice(0, rows.length, ...savedRows)
        receipts.splice(0, receipts.length, ...savedReceipts)
        events.splice(0, events.length, ...savedEvents)
        throw e
      }
    },
    async reverseReceipt(receiptId, version, reason) {
      if (role !== 'admin') throw new Error('admin only')
      if (!reason.trim()) throw new Error('a reason is required')
      const x = receipts.find((r) => r.id === receiptId)
      if (!x) throw new Error('payment not found')
      const c = rows.find((r) => r.id === x.chequeId)
      if (!c) throw new Error('cheque not found')
      if (c.version !== version) throw new Error('This cheque was changed by someone else, reload')
      if (x.reversesId) throw new Error('a correction cannot be reversed')
      if (receipts.some((r) => r.reversesId === x.id)) throw new Error('this payment is already reversed')
      if (c.status === 'replaced') throw new Error('payments on a replaced cheque cannot be reversed; edit the new cheque instead')
      const net = receipts.filter((r) => r.chequeId === c.id).reduce((a, r) => a + r.amountPaisa, 0n) - x.amountPaisa
      const before = c.status
      if (before === 'partial_cash' || before === 'closed_full_cash') {
        if (net > 0n) c.status = 'partial_cash'
        else {
          const first = [...receipts].reverse().find((r) => r.chequeId === c.id && r.fromStatus !== 'partial_cash' && r.fromStatus !== 'closed_full_cash')
          c.status = first?.fromStatus ?? 'bounced'
          if (c.status === 'with_agent' && !c.agentId) c.status = 'bounced'
        }
      }
      addReceipt({ chequeId: c.id, amountPaisa: -x.amountPaisa, method: x.method, receivedOn: today, note: reason.trim(), reversesId: x.id, fromStatus: before })
      c.version += 1
      events.unshift({ id: `e${events.length + 1}`, chequeId: c.id, at: new Date().toISOString(), kind: 'receipt_reversed', from: before, to: c.status, note: reason.trim(), actor: 'Test User' })
      return c.version
    },
    async recordReceipt(i) {
      const c = rows.find((r) => r.id === i.chequeId)
      if (!c) throw new Error('cheque not found')
      if (!['with_agent', 'deposited', 'bounced', 'partial_cash'].includes(c.status)) throw new Error('receipts are only accepted on with_agent, deposited, bounced or partial_cash cheques')
      const before = c.status
      const bal = await this.getBalance(i.chequeId)
      if (i.amountPaisa <= 0n || i.amountPaisa > bal) throw new Error('receipt amount exceeds the outstanding balance')
      addReceipt({ chequeId: i.chequeId, amountPaisa: i.amountPaisa, method: i.method, receivedOn: i.receivedOn, note: i.note, fromStatus: before, collectorId: i.collectedBy ?? (role === 'agent' ? 'agent-1' : undefined) })
      c.status = i.amountPaisa === bal ? 'closed_full_cash' : 'partial_cash'
      c.version += 1
      logEvent(c.id, before, c.status, i.note)
    },
    async listCheques() {
      return rows.map((r) => {
        const paid = receipts.filter((x) => x.chequeId === r.id).reduce((a, x) => a + x.amountPaisa, 0n)
        return { ...r, receivedPaisa: paid === 0n ? undefined : paid, bankColor: banks.find((b) => b.name === r.bank)?.color ?? undefined, bankKind: banks.find((b) => b.name === r.bank)?.kind ?? undefined }
      })
    },
    async addCheque(i) {
      const bank = banks.find((b) => b.id === i.bankId)?.name ?? ''
      const no = i.chequeNo.replace(/[\s-]/g, '').toUpperCase()
      if (rows.some((r) => r.bank === bank && r.chequeNoNorm === no && r.party === i.party && r.status !== 'replaced')) {
        throw new Error('duplicate cheque: same bank, cheque number and party already exists')
      }
      rows.push({
        id: `fake-${rows.length + 1}`, bank, party: i.party, chequeNoNorm: no, amountPaisa: i.amountPaisa,
        receivedDate: i.receivedDate, maturityDate: i.maturityDate, status: i.status, version: 1,
        agentId: i.agentId ?? undefined, agent: agents.find((a) => a.id === i.agentId)?.name, note: i.note,
      })
    },
    async transitionCheque(id, to, version, opts) {
      const c = rows.find((r) => r.id === id)
      if (!c) throw new Error('cheque not found')
      if (c.version !== version) throw new Error('This cheque was changed by someone else, reload')
      if (!moves[c.status].includes(to)) throw new Error(`Illegal transition ${c.status} -> ${to}`)
      if (to === 'partial_cash' || (to === 'closed_full_cash' && !['with_agent', 'deposited', 'enquiry', 'redeposit'].includes(c.status))) {
        throw new Error(`use record_receipt to move a cheque to ${to}`)
      }
      if (to === 'with_agent' && !c.agentId) throw new Error('assign an agent before moving the cheque to with_agent')
      if (to === 'closed_full_cash' && c.status === 'with_agent' && c.maturityDate > today) throw new Error('cannot mark full before the cheque date')
      const from = c.status
      c.status = to
      c.version += 1
      if (to === 'bounced' && opts?.nextActionDate) c.nextActionDate = opts.nextActionDate
      logEvent(c.id, from, to, opts?.note)
    },
    async moveChequePath(id, to, version, opts) {
      const c = rows.find((r) => r.id === id)
      if (!c) throw new Error('cheque not found')
      if (c.version !== version) throw new Error('This cheque was changed by someone else, reload')
      const path = multiHopPaths(role, c.status, allowed)[to]
      if (!path) throw new Error(`no allowed path from ${c.status} to ${to} for role ${role}`)
      for (let i = 1; i < path.length; i++) {
        const last = i === path.length - 1
        const from = c.status
        c.status = path[i]
        c.version += 1
        logEvent(c.id, from, path[i], last ? opts?.note : `via path to ${to}`)
      }
      if (to === 'bounced' && opts?.nextActionDate) c.nextActionDate = opts.nextActionDate
    },
    async listEvents(chequeId) {
      return events.filter((e) => e.chequeId === chequeId).map(({ chequeId: _c, ...e }) => ({ ...e }))
    },
    async unflagHandover(id, version, agentId, reason) {
      if (role !== 'admin') throw new Error('admin only')
      const c = rows.find((r) => r.id === id)
      if (!c || c.status !== 'party_flagged') throw new Error('flagged cheque not found')
      if (c.version !== version) throw new Error('This cheque was changed by someone else, reload')
      const agent = agents.find((a) => a.id === agentId && a.active !== false)
      if (!agent || !reason.trim()) throw new Error('agent and reason required')
      const from = c.status
      c.status = 'with_agent'
      c.agentId = agentId
      c.agent = agent.name
      c.version += 1
      logEvent(id, from, c.status, 'Unflag party and hand over: ' + reason)
    },
    async adminResetStatus(id, to, version, reason) {
      const c = rows.find((r) => r.id === id)
      if (!c) throw new Error('cheque not found')
      if (c.version !== version) throw new Error('This cheque was changed by someone else, reload')
      if (!reason.trim()) throw new Error('a reason is required to reset a status')
      if (['partial_cash', 'closed_full_cash', 'replaced'].includes(to)) throw new Error(`cannot reset to ${to}`)
      if (c.status === to) throw new Error(`cheque is already ${to}`)
      c.status = to
      c.version += 1
    },
    async returnCheque(id, version, note) {
      const c = rows.find((r) => r.id === id)
      if (!c) throw new Error('cheque not found')
      if (c.version !== version) throw new Error('This cheque was changed by someone else, reload')
      if (!['with_agent', 'bounced', 'partial_cash'].includes(c.status)) throw new Error(`a ${c.status} cheque cannot be returned`)
      if (!c.agentId) throw new Error('no agent holds this cheque')
      const from = c.status
      if (c.status === 'with_agent') c.status = 'in_office'
      c.agentId = undefined
      c.agent = undefined
      c.version += 1
      events.unshift({ id: `e${events.length + 1}`, chequeId: id, at: new Date().toISOString(), kind: 'returned', from, to: c.status, note: note ?? '', actor: 'Test User' })
    },
    async postponeCheque(id, version, newDate, note) {
      const c = rows.find((r) => r.id === id)
      if (!c) throw new Error('cheque not found')
      if (c.version !== version) throw new Error('This cheque was changed by someone else, reload')
      if (c.status !== 'with_agent' && c.status !== 'bounced') throw new Error(`a ${c.status} cheque cannot be postponed`)
      if (!c.agentId) throw new Error('hand the cheque to an agent before giving it a new date')
      const written = c.originalMaturityDate ?? c.maturityDate
      if (newDate <= today) throw new Error('the new date must be after today')
      if (newDate < written || newDate > addMonths(written, 6)) throw new Error('the new date is outside the bank limit')
      const from = c.maturityDate
      const was = c.status
      c.status = 'with_agent'
      c.originalMaturityDate = written
      c.maturityDate = newDate
      c.nextActionDate = newDate
      c.version += 1
      events.unshift({ id: `e${events.length + 1}`, chequeId: id, at: new Date().toISOString(), kind: 'postponed', from: was, to: 'with_agent', note: note ?? '', actor: 'Test User', dates: { from, to: newDate } })
    },
    async partPaidNewCheque(i) {
      const c = rows.find((r) => r.id === i.chequeId)
      if (!c) throw new Error('cheque not found')
      if (c.version !== i.version) throw new Error('This cheque was changed by someone else, reload')
      if (!['bounced', 'partial_cash'].includes(c.status)) throw new Error(`Illegal transition ${c.status} -> replaced`)
      const bal = await this.getBalance(c.id)
      if (c.status === 'bounced' && i.amountPaisa <= 0n) throw new Error('enter the amount paid now')
      if (i.amountPaisa >= bal) throw new Error('the amount paid now must be less than the balance')
      if (i.amountPaisa > 0n) addReceipt({ chequeId: c.id, amountPaisa: i.amountPaisa, method: i.method, receivedOn: i.receivedOn, note: i.note, fromStatus: c.status })
      const bank = banks.find((b) => b.id === i.newBankId)?.name ?? c.bank
      const next: Cheque = {
        ...c, id: `fake-${rows.length + 1}`, bank, chequeNoNorm: i.newChequeNo, amountPaisa: bal - i.amountPaisa,
        receivedDate: today, maturityDate: i.newMaturityDate, originalMaturityDate: undefined,
        status: c.agentId ? 'with_agent' : 'in_office', version: 1,
      }
      c.status = 'replaced'
      c.version += 1
      rows.push(next)
      return `CH-${rows.length}`
    },
    async replaceCheque(id, version, newChequeNo) {
      const c = rows.find((r) => r.id === id)
      if (!c) throw new Error('cheque not found')
      if (c.version !== version) throw new Error('This cheque was changed by someone else, reload')
      if (!['bounced', 'partial_cash'].includes(c.status)) throw new Error(`Illegal transition ${c.status} -> replaced`)
      const bal = await this.getBalance(id)
      c.status = 'replaced'
      c.version += 1
      rows.push({
        ...c, id: `fake-${rows.length + 1}`, chequeNoNorm: newChequeNo.replace(/[\s-]/g, '').toUpperCase(),
        amountPaisa: bal, status: 'in_office', version: 1,
      })
    },
    async listBanks(includeInactive = false) {
      return banks.filter((b) => includeInactive || b.active).map((b) => ({ ...b }))
    },
    async listParties() {
      return parties.map((p) => ({ ...p }))
    },
    async addBank(i) {
      if (banks.some((b) => normaliseName(b.name) === normaliseName(i.name))) {
        throw new Error(`Duplicate bank: "${i.name.trim()}" already exists`)
      }
      banks.push({ id: `b${banks.length + 1}`, name: i.name.trim(), kind: i.kind, active: true, color: nextBankColor(banks.map((b) => b.color)) })
    },
    async previewBankMerge(id) {
      if (role !== 'admin') throw new Error('admin only')
      return rows.filter((c) => c.bank === banks.find((b) => b.id === id)?.name).length
    },
    async mergeBanks(source, target) {
      if (role !== 'admin') throw new Error('admin only')
      const from = banks.find((b) => b.id === source)
      const to = banks.find((b) => b.id === target)
      if (!from || !to || from === to) throw new Error('Choose a different bank')
      const matching = rows.filter((c) => c.bank === from.name)
      if (matching.some((c) => rows.some((d) => d.bank === to.name && d.party === c.party && d.chequeNoNorm === c.chequeNoNorm))) throw new Error('Conflicting cheques')
      matching.forEach((c) => { c.bank = to.name })
      from.active = false
      return matching.length
    },
    async setBankActive(id, active) {
      const b = banks.find((x) => x.id === id)
      if (!b) throw new Error('bank not found')
      b.active = active
    },
    async deleteBank(id) {
      const i = banks.findIndex((x) => x.id === id)
      if (i < 0) throw new Error('bank not found')
      if (rows.some((r) => r.bank === banks[i].name)) throw new Error('Cheques, deleted ones included, still use this bank. Switch it off instead.')
      banks.splice(i, 1)
    },
    async deleteParty(id) {
      const i = parties.findIndex((x) => x.id === id)
      if (i < 0) throw new Error('party not found')
      if (rows.some((r) => r.party === parties[i].name)) throw new Error('party has cheques and cannot be deleted')
      parties.splice(i, 1)
    },
    async addParty(i) {
      if (parties.some((p) => normaliseName(p.name) === normaliseName(i.name))) {
        throw new Error(`Duplicate party: "${i.name.trim()}" already exists`)
      }
      const id = `p${parties.length + 1}`
      parties.push({ id, name: i.name.trim(), phone: i.phone ?? null, address: i.address ?? null })
      return id
    },
    async listAgents(includeInactive = false) {
      return agents.filter((a) => includeInactive || a.active).map((a) => ({ ...a }))
    },
    async deleteCheque(id, version) {
      const i = rows.findIndex((r) => r.id === id)
      if (i < 0) throw new Error('cheque not found')
      if (rows[i].version !== version) throw new Error('This cheque was changed by someone else, reload')
      if (receipts.filter((r) => r.chequeId === id).reduce((a, r) => a + r.amountPaisa, 0n) > 0n) {
        throw new Error('this cheque has payments; reverse them before deleting it')
      }
      rows.splice(i, 1)
    },
    async updateCheque(id, version, patch) {
      const c = rows.find((r) => r.id === id)
      if (!c) throw new Error('cheque not found')
      if (c.version !== version) throw new Error('This cheque was changed by someone else, reload')
      if (['closed_full_cash', 'replaced', 'party_flagged'].includes(c.status)) {
        throw new Error(`cheque in status ${c.status} can no longer be edited`)
      }
      if (patch.amountPaisa !== undefined) {
        const paid = receipts.filter((r) => r.chequeId === id).reduce((a, r) => a + r.amountPaisa, 0n)
        if (patch.amountPaisa < paid) throw new Error('amount cannot be below the amount already received')
        c.amountPaisa = patch.amountPaisa
      }
      if (patch.chequeNo !== undefined) c.chequeNoNorm = patch.chequeNo.replace(/[\s-]/g, '').toUpperCase()
      if (patch.receivedDate !== undefined) c.receivedDate = patch.receivedDate
      if (patch.maturityDate !== undefined) c.maturityDate = patch.maturityDate
      if (patch.note !== undefined) c.note = patch.note ?? undefined
      if (patch.bankId !== undefined) c.bank = banks.find((b) => b.id === patch.bankId)?.name ?? c.bank
      if (patch.partyId !== undefined) c.party = parties.find((p) => p.id === patch.partyId)?.name ?? c.party
      if (patch.agentId !== undefined) {
        c.agentId = patch.agentId ?? undefined
        c.agent = agents.find((a) => a.id === patch.agentId)?.name
      }
      c.version += 1
      return c.version
    },
    async updateBank(id, patch) {
      const b = banks.find((x) => x.id === id)
      if (!b) throw new Error('bank not found')
      if (patch.name !== undefined) {
        if (banks.some((x) => x.id !== id && normaliseName(x.name) === normaliseName(patch.name!))) {
          throw new Error(`duplicate bank: "${patch.name.trim()}" already exists`)
        }
        b.name = patch.name.trim()
      }
      if (patch.kind !== undefined) b.kind = patch.kind
      if (patch.active !== undefined) b.active = patch.active
      if (patch.color !== undefined) {
        if (!/^#[0-9a-f]{6}$/i.test(patch.color)) throw new Error('color must be a #rrggbb hex colour')
        b.color = patch.color.toLowerCase()
      }
    },
    async updateParty(id, patch) {
      const p = parties.find((x) => x.id === id)
      if (!p) throw new Error('party not found')
      if (patch.name !== undefined) {
        if (parties.some((x) => x.id !== id && normaliseName(x.name) === normaliseName(patch.name!))) {
          throw new Error(`duplicate party: "${patch.name.trim()}" already exists`)
        }
        p.name = patch.name.trim()
      }
      if (patch.phone !== undefined) p.phone = patch.phone
      if (patch.address !== undefined) p.address = patch.address
    },
    async createAgent(i) {
      if (i.password.length < 10) throw new Error('password must be at least 10 characters')
      const id = `agent-${agents.length + 1}`
      agents.push({ id, name: i.fullName, active: true })
      return { id, email: i.email, role: i.role ?? 'agent' }
    },
    async addRemark(chequeId, remark, nextActionDate) {
      const c = rows.find((r) => r.id === chequeId)
      if (!c) throw new Error('cheque not found')
      const text = remark.trim()
      if (!text) throw new Error('remark cannot be empty')
      if (nextActionDate) {
        if (nextActionDate < today) throw new Error('follow-up date cannot be in the past')
        c.nextActionDate = nextActionDate
        c.version += 1
      }
      remarks.unshift({ id: `r${remarks.length + 1}`, chequeId, at: new Date().toISOString(), note: text, author: 'Test User', nextActionDate })
      events.unshift({ id: `e${events.length + 1}`, chequeId, at: new Date().toISOString(), kind: 'remark', from: c.status, to: c.status, note: text, actor: 'Test User' })
    },
    async listRemarks(chequeId) {
      return remarks.filter((r) => r.chequeId === chequeId).map(({ chequeId: _c, ...r }) => ({ ...r }))
    },
    async setAgentActive(id, active) {
      const a = agents.find((x) => x.id === id)
      if (!a) throw new Error('profile not found')
      a.active = active
    },
  }
}

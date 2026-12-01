/**
 * Writes the confirmed preview rows through the existing repository (RPCs, RLS respected).
 * Row by row: every row gets its own result, and a failed row never stops the others.
 * Re-importing the same file creates nothing: rows that already exist are matches, not new.
 */

import {
  addBank,
  addCheque,
  addParty,
  listBanks,
  listParties,
  normaliseName,
  updateCheque,
  type ChequePatch,
} from '../../data/chequeRepo'
import { bankKey, guessBankKind } from './cells'
import type { Preview, PreviewRow } from './preview'

export type Decision = 'skip' | 'update'

export type Outcome = 'created' | 'updated' | 'skipped' | 'failed'

export interface RowResult {
  line: number
  outcome: Outcome
  message: string
  row: PreviewRow
}

export interface ImportSummary {
  results: RowResult[]
  banksCreated: string[]
  partiesCreated: string[]
  counts: Record<Outcome, number>
}

/** Rows that will be written with these decisions. */
export function rowsToWrite(preview: Preview, decisions: Map<number, Decision>): PreviewRow[] {
  return preview.rows.filter(
    (r) => r.kind === 'new' || (r.kind === 'match' && r.canUpdate && decisions.get(r.line) === 'update'),
  )
}

export async function runImport(
  preview: Preview,
  decisions: Map<number, Decision>,
  onProgress: (done: number, total: number) => void = () => {},
): Promise<ImportSummary> {
  const writes = rowsToWrite(preview, decisions)
  const results: RowResult[] = []
  const banksCreated: string[] = []
  const partiesCreated: string[] = []

  // 1. Banks the written rows need.
  const neededBanks = new Map<string, string>()
  for (const r of writes) if (r.data && !r.data.bankExists) neededBanks.set(bankKey(r.data.bank), r.data.bank)
  const bankErrors = new Map<string, string>()
  for (const [key, name] of neededBanks) {
    try {
      await addBank({ name, kind: guessBankKind(name) })
      banksCreated.push(name)
    } catch (e) {
      // Created meanwhile by someone else: fine, it is looked up below.
      if (!/duplicate/i.test(msg(e))) bankErrors.set(key, msg(e))
    }
  }
  const bankIds = new Map((await listBanks(true)).map((b) => [bankKey(b.name), b.id]))

  // 2. Parties the written rows need (create_cheque would add them too; updates need the id).
  const neededParties = new Map<string, string>()
  for (const r of writes) if (r.data && !r.data.partyExists) neededParties.set(normaliseName(r.data.party), r.data.party)
  for (const name of neededParties.values()) {
    try {
      await addParty({ name })
      partiesCreated.push(name)
    } catch {
      // Duplicate (added meanwhile) is fine. Anything else: new rows still get the party through
      // create_cheque's own upsert; an update with this party fails below with a clear reason.
    }
  }
  const partyIds = new Map((await listParties()).map((p) => [normaliseName(p.name), p.id]))

  // 3. Rows, in sheet order.
  const total = writes.length
  let done = 0
  for (const r of preview.rows) {
    const willWrite = writes.includes(r)
    if (!willWrite) {
      results.push({ line: r.line, outcome: 'skipped', message: skipMessage(r), row: r })
      continue
    }
    const d = r.data!
    try {
      if (r.kind === 'new') {
        const bankId = bankIds.get(bankKey(d.bank))
        if (!bankId) throw new Error(bankErrors.get(bankKey(d.bank)) ?? `bank "${d.bank}" could not be created`)
        await addCheque({
          bankId,
          party: d.party,
          chequeNo: d.chequeNo,
          amountPaisa: d.amountPaisa,
          receivedDate: d.receivedDate,
          maturityDate: d.maturityDate,
          status: d.status,
          agentId: d.agentId ?? null,
          note: d.note,
        })
        results.push({ line: r.line, outcome: 'created', message: 'Added', row: r })
      } else {
        const ex = r.existing!
        const patch: ChequePatch = {}
        for (const c of r.changes) {
          if (!c.applies) continue
          if (c.field === 'party') {
            const id = partyIds.get(normaliseName(d.party))
            if (!id) throw new Error(`party "${d.party}" could not be created`)
            patch.partyId = id
          }
          if (c.field === 'amount') patch.amountPaisa = d.amountPaisa
          if (c.field === 'receivedDate') patch.receivedDate = d.receivedDate
          if (c.field === 'maturityDate') patch.maturityDate = d.maturityDate
          if (c.field === 'agent') patch.agentId = d.agentId ?? null
          if (c.field === 'note') patch.note = d.note ?? null
        }
        await updateCheque(ex.id, ex.version, patch)
        const names = r.changes.filter((c) => c.applies).map((c) => c.label.toLowerCase())
        results.push({ line: r.line, outcome: 'updated', message: `Updated ${names.join(', ')}`, row: r })
      }
    } catch (e) {
      results.push({ line: r.line, outcome: 'failed', message: msg(e), row: r })
    }
    done++
    onProgress(done, total)
  }

  const counts: Record<Outcome, number> = { created: 0, updated: 0, skipped: 0, failed: 0 }
  for (const x of results) counts[x.outcome]++
  return { results, banksCreated, partiesCreated, counts }
}

function skipMessage(r: PreviewRow): string {
  if (r.kind === 'error') return `Not imported: ${r.reasons.join('; ')}`
  if (r.kind === 'dup') return `Not imported: duplicate of row ${r.dupOf}`
  if (r.kind === 'match') {
    if (r.updateBlockedReason) return `Already in the app; not updated: ${r.updateBlockedReason}`
    return r.changes.some((c) => c.applies) ? 'Already in the app; left as it is' : 'Already in the app, no changes'
  }
  return 'Skipped'
}

function msg(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

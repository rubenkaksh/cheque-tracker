/** Bulk actions on selected cheques: pure planning, then sequential execution through the repo. */

import { deleteCheque, moveChequePath, transitionCheque, updateCheque, type Cheque, type MoveOpts } from '../../data/chequeRepo'
import type { ChequeStatus } from '../../data/transitions'
import { isWithAgent } from '../custody'
import { moveOptions, type MoveSpec } from '../MoveHost'

type SpecFor = (c: Cheque) => MoveSpec

/** move / path: set the agent, then move to with_agent. reassign: only the agent changes. */
export interface HandoverStep {
  cheque: Cheque
  kind: 'move' | 'path' | 'reassign'
}

export interface HandoverSkip {
  cheque: Cheque
  reason: 'held' | 'status'
}

/** Same rules as AssignAgentPanel / MoveHost, one cheque at a time. */
export function planHandover(cheques: Cheque[], agentId: string, specFor: SpecFor): { steps: HandoverStep[]; skipped: HandoverSkip[] } {
  const steps: HandoverStep[] = []
  const skipped: HandoverSkip[] = []
  for (const cheque of cheques) {
    if (isWithAgent(cheque) && cheque.agentId === agentId) {
      skipped.push({ cheque, reason: 'held' })
      continue
    }
    const spec = specFor(cheque)
    if (spec.allowedTo.includes('with_agent')) steps.push({ cheque, kind: 'move' })
    else if (spec.pathTo?.with_agent) steps.push({ cheque, kind: 'path' })
    else if (cheque.status === 'with_agent' || cheque.status === 'bounced' || cheque.status === 'partial_cash') steps.push({ cheque, kind: 'reassign' })
    else skipped.push({ cheque, reason: 'status' })
  }
  return { steps, skipped }
}

export async function handOver(step: HandoverStep, agentId: string): Promise<void> {
  const { cheque, kind } = step
  let version = cheque.version
  if (cheque.agentId !== agentId) version = await updateCheque(cheque.id, version, { agentId })
  if (kind === 'move') await transitionCheque(cheque.id, 'with_agent', version)
  else if (kind === 'path') await moveChequePath(cheque.id, 'with_agent', version)
}

/** Hand-over, part payment and replacement each need their own input per cheque. */
const NOT_IN_BULK: ChequeStatus[] = ['with_agent', 'partial_cash', 'replaced']
/** From these, paid in full means recording cash, cheque by cheque. */
const CASH_STAGE: ChequeStatus[] = ['bounced', 'partial_cash', 'bad_debt']

/** The statuses every one of these cheques can move to. */
export function commonTargets(cheques: Cheque[], specFor: SpecFor): ChequeStatus[] {
  if (cheques.length === 0) return []
  const sets = cheques.map((c) => moveOptions(specFor(c)).map((o) => o.status))
  const needsCash = cheques.some((c) => CASH_STAGE.includes(c.status))
  return sets[0].filter(
    (s) => !NOT_IN_BULK.includes(s) && !(s === 'closed_full_cash' && needsCash) && sets.every((set) => set.includes(s)),
  )
}

/** Direct move or multi-hop path, decided as MoveHost does. */
export function moveKind(spec: MoveSpec, to: ChequeStatus): 'direct' | 'path' {
  return spec.pathTo?.[to] && !spec.allowedTo.includes(to) ? 'path' : 'direct'
}

export async function moveOne(c: Cheque, to: ChequeStatus, spec: MoveSpec, opts?: MoveOpts): Promise<void> {
  if (moveKind(spec, to) === 'path') await moveChequePath(c.id, to, c.version, opts)
  else await transitionCheque(c.id, to, c.version, opts)
}

export const deleteOne = (c: Cheque) => deleteCheque(c.id, c.version)

export interface BulkFailure {
  cheque: Cheque
  message: string
}

/** One after another; a failure never stops the rest. */
export async function runBulk<T>(
  items: T[],
  chequeOf: (item: T) => Cheque,
  act: (item: T) => Promise<unknown>,
): Promise<{ succeeded: number; failures: BulkFailure[] }> {
  let succeeded = 0
  const failures: BulkFailure[] = []
  for (const item of items) {
    try {
      await act(item)
      succeeded += 1
    } catch (e) {
      failures.push({ cheque: chequeOf(item), message: e instanceof Error ? e.message : 'Could not update cheque' })
    }
  }
  return { succeeded, failures }
}

export const countCheques = (n: number) => `${n} cheque${n === 1 ? '' : 's'}`
export const totalPaisa = (cs: Cheque[]) => cs.reduce((s, c) => s + c.amountPaisa, 0n)

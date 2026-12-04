import type { Cheque } from '../data/chequeRepo'

/**
 * A cheque is physically with an agent while it is out for collection
 * (with_agent), or bounced/part-paid and handed to an agent for recovery.
 * agent_id is never cleared on later moves, so it alone is not enough:
 * a cheque back in office or deposited still carries its old agent_id.
 */
export function isWithAgent(c: Pick<Cheque, 'status' | 'agentId'>): boolean {
  if (c.status === 'with_agent') return true
  return (c.status === 'bounced' || c.status === 'partial_cash') && !!c.agentId
}

/** with_agent but nobody named: the server allows it through transition_cheque, so the UI flags it. */
export function agentMissing(c: Pick<Cheque, 'status' | 'agentId'>): boolean {
  return c.status === 'with_agent' && !c.agentId
}

export interface Custody {
  text: string
  tone: 'held' | 'missing' | 'info'
}

/** The custody line on the read-only card: who holds the cheque right now. */
export function custodyOf(c: Pick<Cheque, 'status' | 'agent' | 'agentId'>): Custody | null {
  if (agentMissing(c)) return { text: 'Agent not set: swipe ←, choose Edit, tap the agent line', tone: 'missing' }
  if (c.status === 'with_agent') return { text: `With ${c.agent ?? 'agent'}`, tone: 'held' }
  if (isWithAgent(c)) return { text: `With ${c.agent ?? 'agent'} for recovery`, tone: 'held' }
  if (c.status === 'bounced' || c.status === 'partial_cash') return { text: 'On hold at office (no agent)', tone: 'info' }
  if (c.agent) return { text: `Brought by ${c.agent}`, tone: 'info' }
  return null
}

/**
 * Cheque statuses and the allowed_transitions rows.
 * ALLOWED_ROWS mirrors the DB table after migration 0015 (status rework, 2026-12-02). The app reads the
 * live table (listAllowedTransitions); this copy is for the test fake and must stay equal to it.
 * stale, pdc_hold and cleared are gone (cleared = closed_full_cash, "paid in full"); the enum labels stay
 * in the DB, unused, so old cheque_events rows can still name them (LegacyStatus, history list only).
 */

export type ChequeStatus =
  | 'with_agent'
  | 'paid_at_office'
  | 'in_office'
  | 'deposited'
  | 'bounced'
  | 'enquiry'
  | 'closed_full_cash'
  | 'partial_cash'
  | 'replaced'
  | 'redeposit'
  | 'bad_debt'
  | 'party_flagged'

/** Removed in the status rework; only old cheque_events rows can still carry them. */
export type LegacyStatus = 'stale' | 'pdc_hold' | 'cleared'

export const ALL_STATUSES: ChequeStatus[] = [
  'with_agent',
  'paid_at_office',
  'in_office',
  'deposited',
  'bounced',
  'enquiry',
  'closed_full_cash',
  'partial_cash',
  'replaced',
  'redeposit',
  'bad_debt',
  'party_flagged',
]

/** Default status for a newly received cheque (enum has no 'received'; closest is in_office). */
export const DEFAULT_STATUS: ChequeStatus = 'in_office'

export type Role = 'admin' | 'agent'

/** Same rows as public.allowed_transitions (migrations 0015 + 0018). */
export const ALLOWED_ROWS: { from: ChequeStatus; to: ChequeStatus; role: Role }[] = (
  [
    ['with_agent', 'in_office', 'admin'],
    ['with_agent', 'deposited', 'admin'],
    ['paid_at_office', 'in_office', 'admin'],
    ['in_office', 'with_agent', 'admin'],
    ['in_office', 'deposited', 'admin'],
    ['deposited', 'closed_full_cash', 'admin'],
    ['deposited', 'partial_cash', 'admin'],
    ['deposited', 'bounced', 'admin'],
    ['deposited', 'enquiry', 'admin'],
    ['enquiry', 'closed_full_cash', 'admin'],
    ['enquiry', 'bounced', 'admin'],
    ['redeposit', 'closed_full_cash', 'admin'],
    ['redeposit', 'bounced', 'admin'],
    ['redeposit', 'enquiry', 'admin'],
    ['bounced', 'redeposit', 'admin'],
    ['bounced', 'replaced', 'admin'],
    ['bounced', 'partial_cash', 'admin'],
    ['bounced', 'closed_full_cash', 'admin'],
    ['bounced', 'bad_debt', 'admin'],
    ['partial_cash', 'closed_full_cash', 'admin'],
    ['partial_cash', 'replaced', 'admin'],
    ['partial_cash', 'bad_debt', 'admin'],
    ['bad_debt', 'party_flagged', 'admin'],
    ['bad_debt', 'closed_full_cash', 'admin'],
    ['with_agent', 'deposited', 'agent'],
    ['deposited', 'closed_full_cash', 'agent'],
    ['deposited', 'partial_cash', 'agent'],
    ['deposited', 'bounced', 'agent'],
    ['bounced', 'partial_cash', 'agent'],
    ['bounced', 'closed_full_cash', 'agent'],
    ['partial_cash', 'closed_full_cash', 'agent'],
    // 0018 (owner drawing 2026-12-04), hidden until VITE_AGENT_DRAWING=on: see visibleRows
    ['with_agent', 'partial_cash', 'agent'],
    ['with_agent', 'closed_full_cash', 'agent'],
    ['partial_cash', 'replaced', 'agent'],
    ['with_agent', 'partial_cash', 'admin'],
    ['with_agent', 'closed_full_cash', 'admin'],
  ] as [ChequeStatus, ChequeStatus, Role][]
).map(([from, to, role]) => ({ from, to, role }))

type Row = { from: ChequeStatus; to: ChequeStatus; role: Role }

/** The moves of migration 0018 are shown only when the app is built for a database that has it. */
export const agentDrawingOn = (): boolean => import.meta.env.VITE_AGENT_DRAWING === 'on'

function needs0018(r: Row): boolean {
  if (r.from === 'with_agent') return r.to === 'partial_cash' || r.to === 'closed_full_cash'
  return r.role === 'agent' && r.from === 'partial_cash' && r.to === 'replaced'
}

/** allowed_transitions rows as the app may offer them: without the 0018 rows while the flag is off. */
export function visibleRows<T extends Row>(rows: T[]): T[] {
  return agentDrawingOn() ? rows : rows.filter((r) => !needs0018(r))
}

/** Allowed target statuses for a role, keyed by current status. */
export function transitionsFor(role: Role, rows: Row[] = ALLOWED_ROWS): Record<ChequeStatus, ChequeStatus[]> {
  const m = Object.fromEntries(ALL_STATUSES.map((s) => [s, [] as ChequeStatus[]])) as Record<ChequeStatus, ChequeStatus[]>
  for (const r of visibleRows(rows)) if (r.role === role && m[r.from]) m[r.from].push(r.to)
  return m
}

/** Admin moves (kept for callers of the old static map). */
export const TRANSITIONS = transitionsFor('admin')

/** Targets that never sit inside a multi-hop path: each needs its own action (receipt, replace, hand-over). */
const NO_PATH_TARGETS: ChequeStatus[] = ['partial_cash', 'replaced', 'with_agent']
/** closed_full_cash is a plain move only from these; elsewhere it is a receipt. Same rule as move_cheque_path. */
const PLAIN_FULL_CASH_FROM: ChequeStatus[] = ['with_agent', 'deposited', 'enquiry', 'redeposit']

/**
 * Shortest allowed paths from `from` to every status reachable in more than one hop (mirror of the
 * move_cheque_path RPC). Direct (one-hop) targets are not included: they come from transitionsFor.
 * Returned path includes `from` first and the target last.
 */
export function multiHopPaths(
  role: Role,
  from: ChequeStatus,
  rows: Row[] = ALLOWED_ROWS,
): Partial<Record<ChequeStatus, ChequeStatus[]>> {
  const next = transitionsFor(role, rows)
  const found: Partial<Record<ChequeStatus, ChequeStatus[]>> = {}
  const seen = new Set<ChequeStatus>([from])
  let frontier: ChequeStatus[][] = [[from]]
  for (let depth = 1; depth < 6 && frontier.length; depth++) {
    const nextFrontier: ChequeStatus[][] = []
    for (const path of frontier) {
      const cur = path[path.length - 1]
      for (const to of next[cur]) {
        if (seen.has(to)) continue
        if (NO_PATH_TARGETS.includes(to)) continue
        if (to === 'closed_full_cash' && !PLAIN_FULL_CASH_FROM.includes(cur)) continue
        seen.add(to)
        const p = [...path, to]
        if (p.length > 2) found[to] = p
        nextFrontier.push(p)
      }
    }
    frontier = nextFrontier
  }
  return found
}

/** Statuses before deposit, where a matured cheque is ready to take to the bank/SACCOS. */
const PRE_DEPOSIT: ChequeStatus[] = ['with_agent', 'in_office', 'paid_at_office']

/** Matured: maturity date reached, not yet deposited (diagram "Becomes matured"). */
export function isMatured(status: ChequeStatus, maturityDate: string, today: string): boolean {
  return PRE_DEPOSIT.includes(status) && maturityDate <= today
}

/** Statuses that no longer need action on the dashboard. */
export const TERMINAL_STATUSES: ChequeStatus[] = ['closed_full_cash', 'replaced', 'party_flagged']

export function isTerminal(s: ChequeStatus): boolean {
  return TERMINAL_STATUSES.includes(s)
}

/** Status of a history row: current statuses plus the three removed ones (old events). */
export type HistoryStatus = ChequeStatus | LegacyStatus

const LABELS: Record<HistoryStatus, string> = {
  with_agent: 'With agent',
  paid_at_office: 'Paid at office',
  in_office: 'In office',
  deposited: 'Deposited',
  bounced: 'Bounced',
  enquiry: 'Enquiry',
  closed_full_cash: 'Closed (paid in full)',
  partial_cash: 'Partial cash',
  replaced: 'Replaced',
  redeposit: 'Redeposit',
  bad_debt: 'Bad debt',
  party_flagged: 'Party flagged',
  // removed statuses, old history only
  pdc_hold: 'On hold (PDC, old)',
  cleared: 'Cleared (old)',
  stale: 'Stale (old)',
}

const COLORS: Record<HistoryStatus, string> = {
  with_agent: 'blue',
  paid_at_office: 'cyan',
  in_office: 'default',
  deposited: 'geekblue',
  bounced: 'red',
  enquiry: 'orange',
  closed_full_cash: 'green',
  partial_cash: 'lime',
  replaced: 'purple',
  redeposit: 'processing',
  bad_debt: 'magenta',
  party_flagged: 'error',
  pdc_hold: 'gold',
  cleared: 'green',
  stale: 'volcano',
}

export function labelFor(status: HistoryStatus): string {
  return LABELS[status] ?? status
}

/** The name a role reads: to the agent holding it, a with_agent cheque is simply a new one. */
export function labelForRole(status: HistoryStatus, role: Role | null | undefined): string {
  return role === 'agent' && status === 'with_agent' ? 'New' : labelFor(status)
}

export function colorFor(status: HistoryStatus): string {
  return COLORS[status] ?? 'default'
}

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Alert, Button, Empty, Popconfirm, Segmented, Statistic, Tag } from 'antd'
import { CreditCardOutlined, DeleteOutlined, ProfileOutlined, TableOutlined, TeamOutlined, UndoOutlined, UserOutlined } from '@ant-design/icons'
import {
  listAgents,
  listAllowedTransitions,
  listCheques,
  setAgentActive,
  type Agent,
  type AllowedTransition,
  type Cheque,
} from '../data/chequeRepo'
import { isTerminal, multiHopPaths, type ChequeStatus } from '../data/transitions'
import { useAuth } from '../lib/auth'
import { bsMonthRange, todayKathmandu } from '../lib/bsdate'
import { formatNpr } from '../lib/money'
import { isOverdue } from '../lib/overdue'
import ChequeTable from './ChequeTable'
import type { MoveSpec } from './MoveHost'
import { confirmDeleteCheque } from './confirmDelete'
import ChequeWidget from './ChequeWidget'
import Popup from './Popup'
import QuickAddAgent from './QuickAddAgent'
import { agentMissing, isWithAgent } from './custody'

export { isWithAgent } from './custody'

type View = 'today' | 'month' | 'all'
const ALL = '__all__'

interface AgentRow extends Agent {
  held: Cheque[]
  heldPaisa: bigint
  due: Cheque[]
  duePaisa: bigint
}

/**
 * Owner 2026-12-01: agents as chips; picking one shows that agent's cheques,
 * as cards (what they hold now, daily work) or as a table (this month's cheques).
 * Removing an agent deactivates them (history keeps their name); restore brings them back.
 */
export default function AgentsPage() {
  const { session, role } = useAuth()
  const selfId = session?.user.id
  const today = todayKathmandu()
  const month = bsMonthRange(today)
  const [agents, setAgents] = useState<Agent[]>([])
  const [cheques, setCheques] = useState<Cheque[]>([])
  const [allowed, setAllowed] = useState<AllowedTransition[]>([])
  const [error, setError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [picked, setPicked] = useState<string | null>(null)
  const [view, setView] = useState<View>('today')

  const reload = useCallback(async () => {
    try {
      const [a, c] = await Promise.allSettled([listAgents(true), listCheques()])
      if (a.status === 'fulfilled') setAgents(a.value)
      if (c.status === 'fulfilled') setCheques(c.value)
      const failed = [a, c].find((r) => r.status === 'rejected')
      if (failed) throw failed.reason
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load agents')
    }
  }, [])

  useEffect(() => {
    void reload()
    listAllowedTransitions()
      .then(setAllowed)
      .catch(() => setAllowed([]))
  }, [reload])

  const rows: AgentRow[] = useMemo(
    () =>
      agents
        .map((a) => {
          const held = cheques
            .filter((c) => isWithAgent(c) && c.agentId === a.id)
            .sort((x, y) => x.maturityDate.localeCompare(y.maturityDate))
          const due = cheques.filter((c) => c.agentId === a.id && needsAction(c, today)).sort(byMaturity)
          return {
            ...a,
            held,
            heldPaisa: sum(held),
            due,
            duePaisa: sum(due),
          }
        })
        .sort((x, y) => y.due.length - x.due.length || y.held.length - x.held.length || x.name.localeCompare(y.name)),
    [agents, cheques, today],
  )
  const active = rows.filter((r) => r.active !== false)
  const removed = rows.filter((r) => r.active === false)

  // with_agent cheques nobody is named on: they belong to no chip, so list them on their own
  const unassigned = useMemo(() => cheques.filter(agentMissing), [cheques])

  const totalCount = rows.reduce((s, r) => s + r.held.length, 0)
  // Owner 2026-12-01: agent-wise "today" = the agent's open cheques that need action now
  // (maturing today or earlier); chip and header counts follow it
  const allDue = active.flatMap((r) => r.due).sort(byMaturity)
  const dueCount = allDue.length
  const duePaisa = sum(allDue)
  // Owner 2026-12-01: an "All agents" chip first, with the same holding / month views across every agent
  const isAll = picked === ALL || (picked === null && active.length > 0)
  const current = isAll ? undefined : active.find((r) => r.id === picked) ?? active[0]
  const inMonth = (c: Cheque) => c.maturityDate >= month.startAd && c.maturityDate <= month.endAd
  // Owner 2026-12-03: the table views are This month and All (every date)
  const tableRows = cheques.filter(
    (c) => (isAll ? !!c.agentId : !!current && c.agentId === current.id) && (view === 'all' || inMonth(c)),
  )

  const movesFor = (from: ChequeStatus): ChequeStatus[] =>
    allowed.filter((a) => a.role === role && a.from === from).map((a) => a.to)
  const pathsFor = (from: ChequeStatus) => (role === 'admin' || role === 'agent' ? multiHopPaths(role, from, allowed) : {})
  const moveSpec = (c: Cheque): MoveSpec => ({ allowedTo: movesFor(c.status), pathTo: pathsFor(c.status) })

  async function setActive(a: Agent, on: boolean) {
    setError(null)
    try {
      await setAgentActive(a.id, on)
      await reload()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update agent')
    }
  }

  return (
    <div className="mx-auto max-w-5xl p-3 sm:p-6">
      <div className="mb-4 flex items-center justify-between gap-2">
        <h2 className="font-display text-2xl font-bold">Agents</h2>
        <Button type="primary" onClick={() => setAdding(true)}>
          Add agent
        </Button>
      </div>
      {error && <Alert type="error" showIcon message={error} className="mb-4" />}
      <div className="mb-4 flex flex-wrap gap-x-8 gap-y-2" data-testid="with-agents-summary">
        <Statistic title="Need action today" value={dueCount} styles={{ content: { color: dueCount ? '#b42318' : undefined } }} />
        <Statistic title="Amount due" value={formatNpr(Number(duePaisa))} />
        <Statistic title="Held by agents" value={totalCount} />
      </div>
      {unassigned.length > 0 && (
        <Alert
          type="warning"
          showIcon
          className="mb-4"
          data-testid="unassigned-with-agent"
          message={`${unassigned.length} cheque${unassigned.length === 1 ? '' : 's'} marked “with agent” but no agent is set`}
          description={
            <>
              <ul className="m-0 list-none p-0">
                {unassigned.map((c) => (
                  <li key={c.id} className="flex justify-between gap-3 py-1">
                    <span>
                      <span className="font-semibold">{c.party}</span> · {c.bank} · <span className="font-mono">{c.chequeNoNorm}</span>
                    </span>
                    <span className="whitespace-nowrap font-mono">{formatNpr(Number(c.amountPaisa))}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-1 text-xs">On the dashboard, swipe the card left and choose Hand to agent.</div>
            </>
          }
        />
      )}

      {active.length === 0 ? (
        <Empty description="No agents yet" />
      ) : (
        <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label="Agents" data-testid="agent-chips">
          <button
            type="button"
            role="tab"
            aria-selected={isAll}
            data-testid="agent-chip-all"
            onClick={() => setPicked(ALL)}
            className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm transition-colors ${
              isAll ? 'border-ink bg-ink text-white' : 'border-line bg-white hover:border-ink/40'
            }`}
          >
            <TeamOutlined aria-hidden />
            <span className="font-semibold">All agents</span>
            <span className={`min-w-5 rounded-full px-1.5 text-center font-mono text-xs ${isAll ? 'bg-white/20' : 'bg-paper'}`} aria-label={`${dueCount} need action today`}>
              {dueCount}
            </span>
          </button>
          {active.map((r) => {
            const on = !isAll && r.id === current?.id
            return (
              <button
                key={r.id}
                type="button"
                role="tab"
                aria-selected={on}
                data-testid={`agent-chip-${r.id}`}
                onClick={() => setPicked(r.id)}
                className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm transition-colors ${
                  on ? 'border-ink bg-ink text-white' : 'border-line bg-white hover:border-ink/40'
                }`}
              >
                <UserOutlined aria-hidden />
                <span className="font-semibold">{r.name}</span>
                <span
                  className={`min-w-5 rounded-full px-1.5 text-center font-mono text-xs ${on ? 'bg-white/20' : r.due.length ? 'bg-paper' : 'opacity-50'}`}
                  aria-label={`${r.due.length} need action today`}
                >
                  {r.due.length}
                </span>
              </button>
            )
          })}
        </div>
      )}

      {isAll && (
        <section data-testid="agent-panel-all" className="rounded-lg border border-line bg-white p-3 sm:p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-display text-lg font-bold">All agents</div>
              <div className="text-xs text-muted">
                {dueCount} need action today{dueCount > 0 && ` · ${formatNpr(Number(duePaisa))}`} · {active.length} agent
                {active.length === 1 ? '' : 's'} hold {totalCount}
              </div>
            </div>
            <ViewSwitch value={view} onChange={setView} />
          </div>
          {view === 'today' ? (
            allDue.length === 0 ? (
              <Empty description="Nothing needs action today" />
            ) : (
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2" data-testid="today-all">
                {allDue.map((c) => (
                  <ChequeWidget
                    key={c.id}
                    cheque={c}
                    overdue={isOverdue(c, today)}
                    allowedTo={movesFor(c.status)}
                    pathTo={pathsFor(c.status)}
                    onChanged={() => void reload()}
                  />
                ))}
              </div>
            )
          ) : (
            <div data-testid={`${view}-all`}>
              <div className="mb-2 text-xs text-muted">{view === 'all' ? "All agents' cheques, every date" : `Agents' cheques maturing in ${month.label}`}</div>
              <ChequeTable
                emptyText={view === 'all' ? 'No cheques yet' : undefined}
                cheques={tableRows}
                showAgent
                onDelete={(c) => confirmDeleteCheque(c, () => void reload())}
                moveFor={moveSpec}
                onChanged={() => void reload()}
              />
            </div>
          )}
        </section>
      )}

      {current && (
        <section data-testid={`agent-panel-${current.id}`} className="rounded-lg border border-line bg-white p-3 sm:p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-display text-lg font-bold">{current.name}</div>
              <div className="text-xs text-muted">
                {current.due.length} need action today{current.due.length > 0 && ` · ${formatNpr(Number(current.duePaisa))}`} · holds{' '}
                {current.held.length}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <ViewSwitch value={view} onChange={setView} />
              {current.id !== selfId && (
                <Popconfirm
                  title={`Remove ${current.name}?`}
                  description={
                    current.held.length
                      ? `${current.name} still holds ${current.held.length} cheque${current.held.length === 1 ? '' : 's'}. Hand them to someone else first.`
                      : 'They leave the agent lists and can no longer be handed cheques. Past cheques keep their name.'
                  }
                  okText="Remove"
                  okButtonProps={{ danger: true, disabled: current.held.length > 0 }}
                  onConfirm={() => void setActive(current, false)}
                >
                  <Button danger icon={<DeleteOutlined />} aria-label={`Remove ${current.name}`}>
                    <span className="hidden sm:inline">Remove</span>
                  </Button>
                </Popconfirm>
              )}
            </div>
          </div>
          {view === 'today' ? (
            current.due.length === 0 ? (
              <Empty description={`Nothing needs action today for ${current.name}`} />
            ) : (
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2" data-testid={`today-${current.id}`}>
                {current.due.map((c) => (
                  <ChequeWidget
                    key={c.id}
                    cheque={c}
                    overdue={isOverdue(c, today)}
                    allowedTo={movesFor(c.status)}
                    pathTo={pathsFor(c.status)}
                    onChanged={() => void reload()}
                  />
                ))}
              </div>
            )
          ) : (
            <div data-testid={`${view}-${current.id}`}>
              <div className="mb-2 text-xs text-muted">{view === 'all' ? 'All cheques, every date' : `Cheques maturing in ${month.label}`}</div>
              <ChequeTable
                emptyText={view === 'all' ? 'No cheques yet' : undefined}
                cheques={tableRows}
                showAgent={false}
                moveFor={moveSpec}
                onChanged={() => void reload()}
              />
            </div>
          )}
        </section>
      )}

      {removed.length > 0 && (
        <div className="mt-6" data-testid="removed-agents">
          <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Removed agents</div>
          <div className="flex flex-wrap gap-2">
            {removed.map((r) => (
              <Tag key={r.id} className="m-0 flex items-center gap-2 py-1">
                <span className="line-through opacity-70">{r.name}</span>
                <Button size="small" type="link" icon={<UndoOutlined />} onClick={() => void setActive(r, true)}>
                  Restore
                </Button>
              </Tag>
            ))}
          </div>
        </div>
      )}

      <Popup title="Add agent" open={adding} onClose={() => setAdding(false)}>
        <QuickAddAgent
          onCancel={() => setAdding(false)}
          onCreated={() => {
            setAdding(false)
            void reload()
          }}
        />
      </Popup>
    </div>
  )
}

function ViewSwitch({ value, onChange }: { value: View; onChange: (v: View) => void }) {
  return (
    <Segmented<View>
      aria-label="Agent view"
      value={value}
      onChange={onChange}
      options={[
        { value: 'today', icon: <CreditCardOutlined />, label: 'Today' },
        { value: 'month', icon: <TableOutlined />, label: 'This month' },
        { value: 'all', icon: <ProfileOutlined />, label: 'All' },
      ]}
    />
  )
}

const byMaturity = (x: Cheque, y: Cheque) => x.maturityDate.localeCompare(y.maturityDate)
const sum = (cs: Cheque[]) => cs.reduce((s, c) => s + c.amountPaisa, 0n)

/** Open cheque that matures today or earlier: the agent must act on it now. */
export function needsAction(c: Cheque, today: string): boolean {
  return !isTerminal(c.status) && c.maturityDate <= today
}

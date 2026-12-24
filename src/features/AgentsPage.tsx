import { useCallback, useEffect, useMemo, useState } from 'react'
import { Alert, Button, Empty, Form, Input, Popconfirm, Segmented, Statistic, Switch, Tag } from 'antd'
import { CreditCardOutlined, DeleteOutlined, DownOutlined, EditOutlined, UpOutlined, ProfileOutlined, ScheduleOutlined, TeamOutlined, UndoOutlined, UserOutlined } from '@ant-design/icons'
import {
  addDays,
  listAgents,
  listAllowedTransitions,
  listCheques,
  listCollections,
  updateAgent,
  type Collection,
  setAgentActive,
  type Agent,
  type AllowedTransition,
  type Cheque,
} from '../data/chequeRepo'
import { isTerminal, multiHopPaths, visibleRows, type ChequeStatus } from '../data/transitions'
import { isPartPaid, outstandingOf } from '../lib/balance'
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
import ViewModeSwitch, { useViewMode } from './ViewModeSwitch'
import { STATUS_ICONS } from './statusIcons'
import { useHidePaid } from '../lib/useStored'
import TomorrowSection from './TomorrowSection'
import BulkBar from './bulk/BulkBar'
import SelectableCard from './bulk/SelectableCard'
import SelectToolbar from './bulk/SelectToolbar'
import { useSelection } from './bulk/useSelection'

export { isWithAgent } from './custody'

type View = 'collected' | 'today' | 'month' | 'all'
const ALL = '__all__'

interface AgentRow extends Agent {
  held: Cheque[]
  heldPaisa: bigint
  due: Cheque[]
  duePaisa: bigint
}

/**
 * Owner 2026-12-01: agents as chips; picking one shows that agent's cheques.
 * Owner 2026-12-03: every tab as cards (list or grid) or as a table.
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
  const [view, setView] = useState<View>('collected')
  const [collections, setCollections] = useState<Collection[]>([])
  const [expanded, setExpanded] = useState(false)
  const [editing, setEditing] = useState<Agent | null>(null)
  const { mode, layout, setMode } = useViewMode('agents', view, view !== 'today', 'grid')
  const [hidePaid, setHidePaid] = useHidePaid()

  const reload = useCallback(async () => {
    try {
      const [a, c, r] = await Promise.allSettled([listAgents(true), listCheques(), listCollections(today)])
      if (a.status === 'fulfilled') setAgents(a.value)
      if (c.status === 'fulfilled') setCheques(c.value)
      if (r.status === 'fulfilled') setCollections(r.value)
      const failed = [a, c, r].find((r) => r.status === 'rejected')
      if (failed) throw failed.reason
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load agents')
    }
  }, [today])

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
  // Owner 2026-12-03: This month and All (every date) may hide cheques already paid in full
  const rangeRows = cheques
    .filter(
      (c) =>
        (isAll ? !!c.agentId : !!current && c.agentId === current.id) &&
        (view === 'all' || inMonth(c)) &&
        !(hidePaid && c.status === 'closed_full_cash'),
    )
    .sort(byMaturity)

  const movesFor = (from: ChequeStatus): ChequeStatus[] =>
    visibleRows(allowed).filter((a) => a.role === role && a.from === from).map((a) => a.to)
  const pathsFor = (from: ChequeStatus) => (role === 'admin' || role === 'agent' ? multiHopPaths(role, from, allowed) : {})
  const moveSpec = (c: Cheque): MoveSpec => ({ allowedTo: movesFor(c.status), pathTo: pathsFor(c.status) })

  // Legacy receipts have no collector. An agent recorder is shown as an inferred attribution.
  const reversed = new Set(collections.map(r => r.reversesId).filter(Boolean))
  const agentIds = new Set(agents.map(a => a.id))
  const collected = new Map<string, bigint>()
  const inferred = new Set<string>()
  for (const r of collections) {
    const collector = r.collectorId ?? (r.recordedBy && agentIds.has(r.recordedBy) ? r.recordedBy : undefined)
    if (r.amountPaisa <= 0n || reversed.has(r.id) || !collector || (!isAll && collector !== current?.id)) continue
    collected.set(r.chequeId, (collected.get(r.chequeId) ?? 0n) + r.amountPaisa)
    if (!r.collectorId) inferred.add(r.chequeId)
  }
  const collectedRows = cheques.filter(c => collected.has(c.id)).sort(byMaturity)
  const collectedTotal = [...collected.values()].reduce((a, b) => a + b, 0n)

  const tomorrow = addDays(today, 1)
  const tomorrowRows = cheques.filter(
    (c) => !isTerminal(c.status) && c.maturityDate === tomorrow && (isAll ? !!c.agentId : !!current && c.agentId === current.id),
  )
  const visible = !isAll && !current ? [] : view === 'collected' ? collectedRows : view !== 'today' ? rangeRows : [...(isAll ? allDue : (current?.due ?? [])), ...tomorrowRows]
  const selection = useSelection(visible, reload)
  const pickAgent = (id: string) => {
    selection.cancel()
    setPicked(id)
  }
  const pickView = (v: View) => {
    selection.cancel()
    setView(v)
  }

  /** One tab's cheques, as cards or as a table. This month and All carry a caption above. */
  function listing(list: Cheque[], opts: { testId: string; emptyText: string; showAgent: boolean; canDelete: boolean; caption?: string }) {
    if (mode !== 'table' && !opts.caption && list.length === 0) return <Empty description={opts.emptyText} />
    return (
      <div data-testid={opts.testId}>
        {opts.caption && (
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
            <span>{opts.caption}</span>
            <label className="inline-flex items-center gap-1.5">
              {STATUS_ICONS.closed_full_cash}
              Hide paid in full
              <Switch size="small" checked={hidePaid} onChange={setHidePaid} aria-label="Hide paid in full" />
            </label>
          </div>
        )}
        {mode === 'table' ? (
          <ChequeTable
            emptyText={opts.emptyText}
            cheques={list}
            collectedAmounts={view === 'collected' ? collected : undefined}
            showAgent={opts.showAgent && view !== 'collected'}
            onDelete={opts.canDelete ? (c) => confirmDeleteCheque(c, () => void reload()) : undefined}
            moveFor={moveSpec}
            onChanged={() => void reload()}
            selection={selection.selecting ? selection : undefined}
          />
        ) : list.length === 0 ? (
          <Empty description={opts.emptyText} />
        ) : (
          <div className={`grid grid-cols-1 gap-3 ${layout === 'grid' ? 'lg:grid-cols-2' : ''}`} data-testid="agent-cards" data-layout={layout}>
            {list.map((c) => (
              <SelectableCard key={c.id} cheque={c} selection={selection}>
                {view === 'collected' && collected.has(c.id) && (
                  <div className="mb-1 text-xs text-muted">Collected today {formatNpr(Number(collected.get(c.id)))}{inferred.has(c.id) && ' · includes legacy recorder attribution'}</div>
                )}
                <ChequeWidget
                  cheque={c}
                  overdue={isOverdue(c, today)}
                  allowedTo={movesFor(c.status)}
                  pathTo={pathsFor(c.status)}
                  onChanged={() => void reload()}
                />
              </SelectableCard>
            ))}
          </div>
        )}
      </div>
    )
  }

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
        {role === 'admin' && <Button type="primary" onClick={() => setAdding(true)}>Add agent</Button>}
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
                    {isPartPaid(c) ? (
                      <span className="whitespace-nowrap text-right font-mono">
                        <span className="block">Remaining {formatNpr(Number(outstandingOf(c)))}</span>
                        <span className="block text-xs text-muted">cheque {formatNpr(Number(c.amountPaisa))}</span>
                      </span>
                    ) : (
                      <span className="whitespace-nowrap font-mono">{formatNpr(Number(c.amountPaisa))}</span>
                    )}
                  </li>
                ))}
              </ul>
              <div className="mt-1 text-xs">On the dashboard, swipe the card left, choose Edit and tap the agent line.</div>
            </>
          }
        />
      )}

      {active.length === 0 ? (
        <Empty description="No agents yet" />
      ) : (
        <>
        <Button className="mb-2 sm:!hidden" icon={expanded ? <UpOutlined aria-hidden /> : <DownOutlined aria-hidden />} aria-expanded={expanded} aria-controls="agent-list" onClick={() => setExpanded(!expanded)}>
          {expanded ? 'Collapse agent list' : 'Expand agent list'}
        </Button>
        <div id="agent-list" className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label="Agents" data-testid="agent-chips">
          <button
            type="button"
            role="tab"
            aria-selected={isAll}
            data-testid="agent-chip-all"
            onClick={() => pickAgent(ALL)}
            className={`${!expanded && !isAll ? 'hidden sm:flex' : 'flex'} items-center gap-2 rounded-full border px-3 py-1.5 text-sm transition-colors ${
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
                onClick={() => pickAgent(r.id)}
                className={`${!expanded && !on ? 'hidden sm:flex' : 'flex'} items-center gap-2 rounded-full border px-3 py-1.5 text-sm transition-colors ${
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
        </>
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
            <div className="flex flex-wrap items-center gap-2">
              <RangeSwitch value={view} onChange={pickView} />
              <ViewModeSwitch value={mode} onChange={setMode} />
            </div>
          </div>
          <SelectToolbar selection={selection} />
          {view === 'collected' ? (
            <>
              <div className="mb-2 text-sm text-muted">Collected today · {formatNpr(Number(collectedTotal))}</div>
              {inferred.size > 0 && <div className="mb-2 text-xs text-muted">Some older receipts use the recording agent as an estimate of the collector.</div>}
              {listing(collectedRows, { testId: 'collected-all', emptyText: 'No collections today', showAgent: true, canDelete: false })}
            </>
          ) : view === 'today' ? (
            <>
              {listing(allDue, { testId: 'today-all', emptyText: 'Nothing needs action today', showAgent: true, canDelete: true })}
              <TomorrowSection date={tomorrow} cheques={tomorrowRows}>
                {listing(tomorrowRows, { testId: 'tomorrow-all', emptyText: 'Nothing matures tomorrow', showAgent: true, canDelete: true })}
              </TomorrowSection>
            </>
          ) : (
            listing(rangeRows, {
              testId: `${view}-all`,
              caption: view === 'all' ? "All agents' cheques, every date" : `Agents' cheques maturing in ${month.label}`,
              emptyText: view === 'all' ? 'No cheques to show' : 'No cheques this month',
              showAgent: true,
              canDelete: true,
            })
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
            <div className="flex flex-wrap items-center gap-2">
              <RangeSwitch value={view} onChange={pickView} />
              <ViewModeSwitch value={mode} onChange={setMode} />
              {role === 'admin' && <Button icon={<EditOutlined />} aria-label={`Edit ${current.name}`} onClick={() => setEditing(current)}>Edit</Button>}
              {role === 'admin' && current.id !== selfId && (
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
          <SelectToolbar selection={selection} />
          {view === 'collected' ? (
            <>
              <div className="mb-2 text-sm text-muted">Collected today · {formatNpr(Number(collectedTotal))}</div>
              {inferred.size > 0 && <div className="mb-2 text-xs text-muted">Some older receipts use the recording agent as an estimate of the collector.</div>}
              {listing(collectedRows, { testId: `collected-${current.id}`, emptyText: 'No collections today', showAgent: false, canDelete: false })}
            </>
          ) : view === 'today' ? (
            <>
              {listing(current.due, { testId: `today-${current.id}`, emptyText: `Nothing needs action today for ${current.name}`, showAgent: false, canDelete: false })}
              <TomorrowSection date={tomorrow} cheques={tomorrowRows}>
                {listing(tomorrowRows, { testId: `tomorrow-${current.id}`, emptyText: 'Nothing matures tomorrow', showAgent: false, canDelete: false })}
              </TomorrowSection>
            </>
          ) : (
            listing(rangeRows, {
              testId: `${view}-${current.id}`,
              caption: view === 'all' ? 'All cheques, every date' : `Cheques maturing in ${month.label}`,
              emptyText: view === 'all' ? 'No cheques to show' : 'No cheques this month',
              showAgent: false,
              canDelete: false,
            })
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

      <BulkBar selection={selection} specFor={moveSpec} />

      <Popup title="Edit agent" open={editing !== null} onClose={() => setEditing(null)}>
        {editing && <EditAgentForm key={editing.id} agent={editing} onCancel={() => setEditing(null)} onSaved={() => { setEditing(null); void reload() }} />}
      </Popup>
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

function RangeSwitch({ value, onChange }: { value: View; onChange: (v: View) => void }) {
  return (
    <Segmented<View>
      aria-label="Agent range"
      value={value}
      onChange={onChange}
      options={[
        { value: 'collected', icon: <CreditCardOutlined />, label: 'Collected today' },
        { value: 'today', icon: <ScheduleOutlined />, label: 'Needs action' },
        { value: 'month', icon: <ScheduleOutlined />, label: 'This month' },
        { value: 'all', icon: <ProfileOutlined />, label: 'All' },
      ]}
    />
  )
}

const byMaturity = (x: Cheque, y: Cheque) => x.maturityDate.localeCompare(y.maturityDate)
const sum = (cs: Cheque[]) => cs.reduce((s, c) => s + outstandingOf(c), 0n)

/** Open cheque that matures today or earlier: the agent must act on it now. */
export function needsAction(c: Cheque, today: string): boolean {
  return !isTerminal(c.status) && c.maturityDate <= today
}

function EditAgentForm({ agent, onCancel, onSaved }: { agent: Agent; onCancel: () => void; onSaved: () => void }) {
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  async function save(v: { name: string }) {
    setError(null)
    setSaving(true)
    try {
      await updateAgent(agent.id, v.name.trim())
      onSaved()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update agent')
    } finally { setSaving(false) }
  }
  return (
    <Form layout="vertical" initialValues={{ name: agent.name }} onFinish={save}>
      {error && <Alert type="error" showIcon message={error} className="mb-3" />}
      <Form.Item label="Agent name" name="name" rules={[
        { required: true, whitespace: true, message: 'Agent name is required' },
        { min: 2, max: 120, message: 'Enter 2 to 120 characters' },
      ]}><Input maxLength={120} /></Form.Item>
      <div className="flex gap-2">
        <Button type="primary" htmlType="submit" loading={saving}>Save agent</Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </Form>
  )
}

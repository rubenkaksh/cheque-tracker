import DataViewState from '../DataViewState'
import { useEffect, useMemo, useState } from 'react'
import { Alert, Button, Tag, message } from 'antd'
import dayjs from 'dayjs'
import { CheckCircleFilled, DownOutlined } from '@ant-design/icons'
import { addCheque, listAgents, listBanks, listParties, type Agent, type Bank, type Party } from '../../data/chequeRepo'
import { DEFAULT_STATUS, colorFor, labelFor, type ChequeStatus } from '../../data/transitions'
import { useAuth } from '../../lib/auth'
import { todayKathmandu } from '../../lib/bsdate'
import { toPaisa } from '../../lib/money'
import { normaliseChequeNo } from '../../lib/validation'
import ChequeEditor, { amountText } from './ChequeEditor'
import StatusWheel from '../StatusWheel'
import { STATUS_ICONS } from '../statusIcons'
import BankBanner from './BankBanner'
import { FIELD_LABEL, REQUIRED, draftIssues, isFilled, nextEmpty, type Draft, type FieldId } from './fields'

/** create_cheque accepts only these initial statuses for admins. */
export const NEW_STATUSES: ChequeStatus[] = ['with_agent', 'paid_at_office', 'in_office']

interface Added {
  party: string
  amount: string
  chequeNo: string
}

const blank = (keep: Partial<Draft> = {}): Draft => ({
  party: '',
  amount: '',
  chequeNo: '',
  note: '',
  status: DEFAULT_STATUS,
  receivedDate: todayKathmandu(),
  ...keep,
})

/**
 * One blank cheque to fill. Fields come in the owner's order (party, bank, amount, cheque no, dates,
 * agent, remark) and each Enter / pick moves on; any field can be tapped to fill it out of order.
 */
export default function NewChequePage({
  onDone,
  onDirtyChange,
}: {
  onDone: () => void
  onDirtyChange?: (dirty: boolean) => void
}) {
  const { role, session } = useAuth()
  const agentMode = role === 'agent'
  const selfId = session?.user.id
  const [draft, setDraft] = useState<Draft>(() => blank(agentMode ? { agentId: selfId } : {}))
  /** Admin's explicit status pick; otherwise status follows the agent field. */
  const [statusPick, setStatusPick] = useState<ChequeStatus | null>(null)
  const [active, setActive] = useState<FieldId | null>('party')
  const [touched, setTouched] = useState<ReadonlySet<FieldId>>(new Set())
  const [dupError, setDupError] = useState<string | null>(null)
  const [statusOpen, setStatusOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [added, setAdded] = useState<Added[]>([])
  const [banks, setBanks] = useState<Bank[]>([])
  const [agents, setAgents] = useState<Agent[]>([])
  const [parties, setParties] = useState<Party[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let alive = true
    setLoadError(null)
    setLoading(true)
    Promise.all([listBanks(), agentMode ? Promise.resolve([]) : listAgents(), listParties()])
      .then(([b, a, c]) => {
        if (!alive) return
        setBanks(b)
        setAgents(a)
        setParties(c)
        setLoading(false)
      })
      .catch((e) => { if (alive) { setLoadError(e instanceof Error ? e.message : 'Could not load banks and agents'); setLoading(false) } })
    return () => {
      alive = false
    }
  }, [agentMode, reloadKey])

  const status: ChequeStatus = agentMode ? 'with_agent' : (statusPick ?? (draft.agentId ? 'with_agent' : DEFAULT_STATUS))
  const full: Draft = { ...draft, status }
  const issues = draftIssues(full)
  const locked = useMemo(() => new Set<FieldId>(agentMode ? ['agent'] : []), [agentMode])
  const dirty = draft.party !== '' || !!draft.bankId || draft.amount !== '' || draft.chequeNo !== '' || !!draft.maturityDate || draft.note !== ''

  useEffect(() => {
    onDirtyChange?.(dirty)
  }, [dirty, onDirtyChange])

  // Errors show only on fields the user has been through (or after a failed Add).
  const errors: Partial<Record<FieldId, string>> = {}
  for (const [f, m] of Object.entries(issues) as [FieldId, string][]) if (touched.has(f)) errors[f] = m
  if (dupError) errors.chequeNo = dupError

  const missing = [...REQUIRED].filter((f) => !isFilled(full, f))
  if (status === 'with_agent' && !draft.agentId) missing.push('agent')
  const valid = Object.keys(issues).length === 0

  const earlyMaturity =
    draft.receivedDate &&
    draft.maturityDate &&
    dayjs(draft.maturityDate).isBefore(dayjs(draft.receivedDate).subtract(6, 'month'), 'day')

  function commit(field: FieldId, patch: Partial<Draft>, advance: boolean) {
    const next = { ...draft, ...patch }
    setDraft(next)
    setTouched((t) => new Set(t).add(field))
    if (field === 'chequeNo') setDupError(null)
    setActive(advance ? nextEmpty(next, field, new Set(['note', ...locked])) : null)
  }

  async function add() {
    if (!valid) {
      setTouched(new Set([...REQUIRED, 'agent', 'note']))
      const first = missing[0] ?? (Object.keys(issues)[0] as FieldId | undefined)
      if (first) setActive(first)
      return
    }
    setSaving(true)
    setDupError(null)
    try {
      await addCheque({
        bankId: draft.bankId!,
        party: draft.party.trim(),
        chequeNo: normaliseChequeNo(draft.chequeNo),
        amountPaisa: BigInt(toPaisa(draft.amount)),
        receivedDate: draft.receivedDate!,
        maturityDate: draft.maturityDate!,
        status,
        agentId: draft.agentId ?? undefined,
        note: draft.note.trim() || undefined,
      })
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not save cheque'
      if (msg.toLowerCase().includes('duplicate')) {
        setDupError(msg)
        setActive('chequeNo')
      } else message.error(msg)
      return
    } finally {
      setSaving(false)
    }
    message.success('Cheque added')
    setAdded((a) => [{ party: draft.party.trim(), amount: amountText(draft.amount) ?? '', chequeNo: normaliseChequeNo(draft.chequeNo) }, ...a])
    // Next cheque from the same pile: keep the received date and the agent.
    setDraft(blank({ receivedDate: draft.receivedDate, agentId: draft.agentId }))
    setStatusPick(null)
    setTouched(new Set())
    setActive('party')
    if (!parties.some((p) => p.name.trim().toLowerCase() === draft.party.trim().toLowerCase())) {
      listParties().then(setParties).catch(() => {})
    }
  }

  // The small cheque the user throws at a status: the draft so far.
  const draftBank = banks.find((b) => b.id === draft.bankId)
  const draftToken = (
    <div className="w-44 overflow-hidden rounded-md border border-line bg-[#fbf8ee] shadow-card">
      <div className="px-2 pt-1.5">
        <BankBanner name={draftBank?.name ?? 'Bank'} color={draftBank?.color} kind={draftBank?.kind} small />
      </div>
      <div className="px-2 py-1.5">
        <div className="truncate text-xs font-medium">{draft.party.trim() || 'Party'}</div>
        <div className="font-mono text-sm font-bold">{amountText(draft.amount) ?? 'Amount'}</div>
      </div>
    </div>
  )

  const statusTag = agentMode ? (
    <Tag color={colorFor(status)} icon={STATUS_ICONS[status]} className="!m-0">
      {labelFor(status)}
    </Tag>
  ) : (
    <button
      type="button"
      data-testid="status-chip"
      aria-label={`Status: ${labelFor(status)}`}
      onClick={() => setStatusOpen(true)}
      className="rounded"
    >
      <Tag color={colorFor(status)} icon={STATUS_ICONS[status]} className="!m-0 cursor-pointer">
        {labelFor(status)} <DownOutlined className="text-[9px]" />
      </Tag>
    </button>
  )

  if (loading) return <DataViewState kind="loading" title="Loading cheque options" />

  return (
    <div className="mx-auto max-w-xl p-3 sm:p-6">
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <h2 className="font-display text-2xl font-bold">New cheque</h2>
        <Button type="link" className="!px-0" onClick={onDone}>
          Back to dashboard
        </Button>
      </div>
      <p className="mb-3 text-sm text-muted">Fill it like the paper one. Tap any line to jump to it.</p>
      {loadError && (
        <Alert
          type="error"
          showIcon
          message={loadError}
          className="mb-3"
          action={
            <Button size="small" onClick={() => setReloadKey((k) => k + 1)}>
              Retry
            </Button>
          }
        />
      )}

      <div data-testid="new-cheque" className="relative overflow-hidden rounded-md border border-line bg-[#fbf8ee] p-3 shadow-card">
        <ChequeEditor
          draft={full}
          banks={banks}
          agents={agents}
          parties={parties}
          active={active}
          onActivate={setActive}
          onCommit={commit}
          errors={errors}
          locked={locked}
          canAddBank={!agentMode}
          canAddAgent={!agentMode}
          onBankAdded={(b) => setBanks((bs) => (bs.some((x) => x.id === b.id) ? bs : [...bs, b]))}
          onAgentAdded={(a) => setAgents((as) => (as.some((x) => x.id === a.id) ? as : [...as, a]))}
          fallback={agentMode ? { agent: 'you' } : undefined}
          blanks
          statusTag={statusTag}
          footerRight={
            <span className="font-sans text-[10px] text-muted/80">
              {missing.length === 0 ? 'ready' : `${missing.length} to go`}
            </span>
          }
        />
      </div>

      {earlyMaturity && (
        <div className="mt-2 text-sm text-amber">Warning: maturity is more than 6 months before the received date.</div>
      )}

      <Button
        type="primary"
        size="large"
        block
        className="!mt-4"
        loading={saving}
        onClick={() => void add()}
        data-testid="add-cheque"
      >
        {valid
          ? 'Add cheque'
          : missing.length > 2
            ? `Needs ${missing.length} more fields`
            : `Needs ${missing.map((f) => FIELD_LABEL[f].toLowerCase()).join(', ') || 'a fix'}`}
      </Button>

      {added.length > 0 && (
        <section className="mt-6" aria-label="Added today">
          <h3 className="mb-2 text-sm font-semibold text-muted">Added now: {added.length}</h3>
          <ul className="flex flex-col gap-1.5" data-testid="added-list">
            {added.map((a, i) => (
              <li key={`${a.chequeNo}-${i}`} className="flex items-center gap-2 rounded border border-line bg-white px-3 py-2 text-sm">
                <CheckCircleFilled className="text-green" aria-hidden />
                <span className="flex-1 truncate font-medium">{a.party}</span>
                <span className="font-mono text-xs text-muted">⑈{a.chequeNo}⑈</span>
                <span className="font-mono text-sm font-bold">{a.amount}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!agentMode && statusOpen && (
        <StatusWheel
          options={NEW_STATUSES}
          origin={null}
          dragFromStart={false}
          token={draftToken}
          onClose={() => setStatusOpen(false)}
          onPick={(s) => {
            setStatusPick(s)
            setStatusOpen(false)
            if (s === 'with_agent' && !draft.agentId) setActive('agent')
          }}
        />
      )}
    </div>
  )
}

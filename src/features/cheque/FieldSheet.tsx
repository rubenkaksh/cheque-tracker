import DataViewState from '../DataViewState'
import { useState, type KeyboardEvent } from 'react'
import { Alert, Button, Input } from 'antd'
import dayjs from 'dayjs'
import { CheckOutlined, PlusOutlined, UserOutlined } from '@ant-design/icons'
import { addBank, listBanks, normaliseName, type Agent, type Bank, type BankKind } from '../../data/chequeRepo'
import { labelFor, type ChequeStatus } from '../../data/transitions'
import { bankColor } from '../../lib/bankColors'
import { addDays } from '../../data/chequeRepo'
import { formatBsAd, todayKathmandu } from '../../lib/bsdate'
import BsCalendar from '../BsCalendar'
import BankKindIcon from './BankKindIcon'
import { STATUS_ICONS } from '../statusIcons'
import Popup, { isTouchDevice } from '../Popup'
import QuickAddAgent from '../QuickAddAgent'
import { FIELD_LABEL } from './fields'

export type SheetKind = 'bank' | 'agent' | 'receivedDate' | 'maturityDate' | 'status'

interface Common {
  open: boolean
  onClose: () => void
}

/** Bank / SACCOS picker: colour dot + name, search, "+ Add" (admins) as bank or SACCOS. */
export function BankSheet({
  open,
  onClose,
  banks,
  value,
  canAdd,
  onPick,
  onBankAdded,
}: Common & {
  banks: Bank[]
  value?: string
  canAdd: boolean
  onPick: (bankId: string) => void
  onBankAdded: (b: Bank) => void
}) {
  const [q, setQ] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const needle = normaliseName(q)
  const shown = banks.filter((b) => !needle || normaliseName(b.name).includes(needle))
  const exact = banks.some((b) => normaliseName(b.name) === needle)
  // Desktop keyboard: type to filter, Up/Down to move, Enter to pick (owner 2026-12-01).
  const [cursor, setCursor] = useState(0)
  const at = Math.min(cursor, Math.max(shown.length - 1, 0))

  function onKey(e: KeyboardEvent) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!shown.length) return
      const next = (at + (e.key === 'ArrowDown' ? 1 : shown.length - 1)) % shown.length
      setCursor(next)
      document.getElementById(`bank-opt-${shown[next].id}`)?.scrollIntoView?.({ block: 'nearest' })
    } else if (e.key === 'Enter' && shown[at]) {
      e.preventDefault()
      onPick(shown[at].id)
    }
  }

  async function add(kind: BankKind) {
    setError(null)
    setBusy(true)
    try {
      const name = q.trim()
      await addBank({ name, kind })
      const saved = (await listBanks(true)).find((b) => normaliseName(b.name) === normaliseName(name))
      if (!saved) throw new Error('Bank was added but could not be read back')
      setQ('')
      onBankAdded(saved)
      onPick(saved.id)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not add bank')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Popup title={FIELD_LABEL.bank} open={open} onClose={onClose}>
      <Input
        // phones: the keyboard would cover the list, so the search stays visible but is not focused for you
        autoFocus={!isTouchDevice()}
        allowClear
        aria-label="Find bank"
        placeholder={canAdd ? 'Find or add a bank / SACCOS' : 'Find a bank / SACCOS'}
        value={q}
        onChange={(e) => {
          setQ(e.target.value)
          setCursor(0)
        }}
        onKeyDown={onKey}
        role="combobox"
        aria-expanded
        aria-controls="bank-options"
        aria-activedescendant={shown[at] ? `bank-opt-${shown[at].id}` : undefined}
        className="mb-3"
      />
      {error && <Alert type="error" showIcon message={error} className="mb-3" />}
      <div className="flex flex-col gap-1" role="listbox" aria-label="Banks" id="bank-options">
        {shown.map((b, i) => (
          <button
            key={b.id}
            id={`bank-opt-${b.id}`}
            type="button"
            role="option"
            data-active={i === at || undefined}
            onMouseEnter={() => setCursor(i)}
            aria-selected={b.id === value}
            onClick={() => onPick(b.id)}
            className="flex items-center gap-3 rounded-md px-3 py-2.5 text-left hover:bg-paper active:bg-line data-[active]:bg-paper data-[active]:ring-1 data-[active]:ring-line"
          >
            <BankKindIcon kind={b.kind} className="h-5 w-5" style={{ color: bankColor(b.name, b.color) }} />
            <span className="flex-1 font-display text-sm font-bold uppercase tracking-[0.08em]" style={{ color: bankColor(b.name, b.color) }}>
              {b.name}
            </span>
            <span className="text-[11px] text-muted">{b.kind === 'saccos' ? 'SACCOS' : 'Bank'}</span>
            {b.id === value && <CheckOutlined className="text-green" aria-hidden />}
          </button>
        ))}
        {shown.length === 0 && !canAdd && <DataViewState kind="empty" title="No bank matches" detail="Try another name." />}
      </div>
      {canAdd && q.trim().length >= 2 && !exact && (
        <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
          <Button icon={<PlusOutlined />} loading={busy} onClick={() => void add('bank')}>
            Add “{q.trim()}” as bank
          </Button>
          <Button icon={<PlusOutlined />} loading={busy} onClick={() => void add('saccos')}>
            as SACCOS
          </Button>
        </div>
      )}
    </Popup>
  )
}

/** Agent picker: agents, "No agent", "+ Add agent" (admins). */
export function AgentSheet({
  open,
  onClose,
  agents,
  value,
  canAdd,
  onPick,
  onAgentAdded,
}: Common & {
  agents: Agent[]
  value?: string
  canAdd: boolean
  onPick: (agentId: string | null) => void
  onAgentAdded: (a: Agent) => void
}) {
  const [adding, setAdding] = useState(false)
  return (
    <Popup title={adding ? 'Add agent' : FIELD_LABEL.agent} open={open} onClose={() => { setAdding(false); onClose() }}>
      {adding ? (
        <QuickAddAgent
          onCancel={() => setAdding(false)}
          onCreated={(a) => {
            setAdding(false)
            onAgentAdded(a)
            onPick(a.id)
          }}
        />
      ) : (
        <div className="flex flex-col gap-1" role="listbox" aria-label="Agents">
          {[{ id: '', name: 'No agent (stays at office)' }, ...agents].map((a) => (
            <button
              key={a.id || 'none'}
              type="button"
              role="option"
              aria-selected={(value ?? '') === a.id}
              onClick={() => onPick(a.id || null)}
              className="flex items-center gap-3 rounded-md px-3 py-2.5 text-left hover:bg-paper active:bg-line"
            >
              <UserOutlined className={a.id ? 'text-green' : 'text-muted'} aria-hidden />
              <span className={`flex-1 text-sm ${a.id ? 'font-medium' : 'text-muted'}`}>{a.name}</span>
              {(value ?? '') === a.id && <CheckOutlined className="text-green" aria-hidden />}
            </button>
          ))}
          {agents.length === 0 && <DataViewState kind="empty" title="No agents available" />}
          {canAdd && (
            <Button type="link" icon={<PlusOutlined />} className="!mt-2 self-start" onClick={() => setAdding(true)}>
              Add agent
            </Button>
          )}
        </div>
      )}
    </Popup>
  )
}

/** BS date sheet: quick chips in one row, then a month grid. Tapping a day commits (no Set button). */
export function DateSheet({
  open,
  onClose,
  field,
  value,
  receivedDate,
  onPick,
}: Common & {
  field: 'receivedDate' | 'maturityDate'
  value?: string
  /** Maturity chips count from the received date (today when none). */
  receivedDate?: string
  onPick: (adIso: string) => void
}) {
  const today = todayKathmandu()
  const base = receivedDate ?? today
  const chips: [string, string][] =
    field === 'receivedDate'
      ? [
          ['Today', today],
          ['Yesterday', addDays(today, -1)],
          ['2 days ago', addDays(today, -2)],
        ]
      : [
          ['Today', today],
          ['+15 days', addDays(base, 15)],
          ['+30 days', addDays(base, 30)],
          ['+45 days', addDays(base, 45)],
          ['+3 months', dayjs(base).add(3, 'month').format('YYYY-MM-DD')],
        ]
  return (
    <Popup title={FIELD_LABEL[field]} open={open} onClose={onClose}>
      <div className="-mx-1 mb-2 flex gap-2 overflow-x-auto px-1 pb-1" aria-label="Quick dates">
        {chips.map(([label, ad]) => (
          <Button
            key={label}
            shape="round"
            className="shrink-0"
            disabled={field === 'receivedDate' && ad > today}
            onClick={() => onPick(ad)}
            title={formatBsAd(ad)}
          >
            {label}
          </Button>
        ))}
      </div>
      <BsCalendar value={value} max={field === 'receivedDate' ? today : undefined} onPick={onPick} />
    </Popup>
  )
}

/** Admin-only status picker for a new cheque. */
export function StatusSheet({
  open,
  onClose,
  options,
  value,
  onPick,
}: Common & { options: ChequeStatus[]; value: ChequeStatus; onPick: (s: ChequeStatus) => void }) {
  return (
    <Popup title="Status" open={open} onClose={onClose}>
      <div className="flex flex-col gap-1" role="listbox" aria-label="Statuses">
        {options.map((s) => (
          <button
            key={s}
            type="button"
            role="option"
            aria-selected={s === value}
            onClick={() => onPick(s)}
            className="flex items-center justify-between rounded-md px-3 py-2.5 text-left text-sm hover:bg-paper active:bg-line"
          >
            <span className="flex items-center gap-2">
              <span aria-hidden className="text-muted">{STATUS_ICONS[s]}</span>
              {labelFor(s)}
            </span>
            {s === value && <CheckOutlined className="text-green" aria-hidden />}
          </button>
        ))}
      </div>
    </Popup>
  )
}

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Tag, message } from 'antd'
import {
  CheckOutlined,
  DeleteOutlined,
  DollarOutlined,
  EditOutlined,
  MessageOutlined,
  SwapOutlined,
  UserSwitchOutlined,
} from '@ant-design/icons'
import { formatAdAsBs, todayKathmandu } from '../lib/bsdate'
import { formatNpr, toPaisa } from '../lib/money'
import {
  addParty,
  listAgents,
  listBanks,
  listParties,
  normaliseName,
  updateCheque,
  type Agent,
  type Bank,
  type Cheque,
  type ChequePatch,
  type Party,
} from '../data/chequeRepo'
import BankBanner from './cheque/BankBanner'
import { STATUS_ICONS } from './statusIcons'
import { normaliseChequeNo } from '../lib/validation'
import ChequeFace from './cheque/ChequeFace'
import ChequeEditor from './cheque/ChequeEditor'
import { draftIssues, type Draft, type FieldId } from './cheque/fields'
import RecordCashModal from './RecordCashModal'
import { colorFor, isMatured, isTerminal, labelFor, type ChequeStatus } from '../data/transitions'
import { confirmDeleteCheque } from './confirmDelete'
import RemarksPanel from './RemarksPanel'
import AssignAgentPanel from './AssignAgentPanel'
import { custodyOf } from './custody'
import { useAuth } from '../lib/auth'
import Popup from './Popup'
import MoveHost, { moveOptions, type MoveSpec } from './MoveHost'
import { animateSpring, SPRINGS, VelocityTracker } from '../lib/spring'

interface Props {
  cheque: Cheque
  overdue: boolean
  /** Statuses the CURRENT role may move this cheque to (from allowed_transitions). */
  allowedTo: ChequeStatus[]
  /** Multi-hop targets (path from the current status, target last); see multiHopPaths. */
  pathTo?: MoveSpec['pathTo']
  onChanged: () => void
  /** Another card is in inline edit: this one is dimmed and fully inert. */
  locked?: boolean
  /** Told when this card enters or leaves inline edit (Dashboard keeps one card in edit at a time). */
  onEditingChange?: (editing: boolean) => void
}

/** Cash-taking targets: the Record cash tray button covers them for bounced / part-paid cheques. */
const RECEIPT_ONLY: ChequeStatus[] = ['partial_cash', 'closed_full_cash']

/** Long-press time before the status wheel opens (ms). */
const HOLD_MS = 500
/** Movement that cancels a long-press and decides swipe vs scroll (px). */
const SLOP = 8

interface Action {
  key: string
  label: string
  icon: ReactNode
  /** Slot background (iOS-style full-height colour). */
  bg: string
  onClick: () => void
}

type Mode = 'idle' | 'pending' | 'swipe' | 'scroll' | 'wheel'

const CONFLICT = /changed by someone else|stale version/i
/** Stands for the cheque's current bank until the bank list has loaded. */
const CURRENT_BANK = '__current'

/** paisa -> "1234.50" (digit-string arithmetic, no floats). */
function paisaToRupees(p: bigint): string {
  const s = p.toString().padStart(3, '0')
  return `${s.slice(0, -2)}.${s.slice(-2)}`
}

function draftOf(c: Cheque, banks: Bank[]): Draft {
  return {
    party: c.party,
    bankId: banks.find((b) => b.name === c.bank)?.id ?? CURRENT_BANK,
    amount: paisaToRupees(c.amountPaisa),
    chequeNo: c.chequeNoNorm,
    receivedDate: c.receivedDate,
    maturityDate: c.maturityDate,
    agentId: c.agentId,
    note: c.note ?? '',
    status: c.status,
  }
}

export default function ChequeWidget({ cheque, overdue, allowedTo, pathTo, onChanged, locked = false, onEditingChange }: Props) {
  const { role } = useAuth()
  const [cashOpen, setCashOpen] = useState(false)
  // ── inline edit: the card itself becomes editable, one field saved at a time ──
  const [editing, setEditing] = useState(false)
  const editingRef = useRef(false)
  editingRef.current = editing
  const onEditingChangeRef = useRef(onEditingChange)
  onEditingChangeRef.current = onEditingChange
  const [lists, setLists] = useState<{ banks: Bank[]; agents: Agent[]; parties: Party[] }>({ banks: [], agents: [], parties: [] })
  const [draft, setDraft] = useState<Draft>(() => draftOf(cheque, []))
  const [active, setActive] = useState<FieldId | null>(null)
  const [fieldErr, setFieldErr] = useState<Partial<Record<FieldId, string>>>({})
  const [savingField, setSavingField] = useState<FieldId | null>(null)
  const versionRef = useRef(cheque.version)
  const [remarksOpen, setRemarksOpen] = useState(false)
  const [assignOpen, setAssignOpen] = useState(false)
  const [wheel, setWheel] = useState<{ origin: { x: number; y: number } | null; drag: boolean } | null>(null)
  const today = todayKathmandu()
  const matured = isMatured(cheque.status, cheque.maturityDate, today)
  const recovery = cheque.status === 'bounced' || cheque.status === 'partial_cash'
  // admin names or changes the holder of a bounced/part-paid cheque, or of one already out with an agent
  const canAssign = role === 'admin' && (recovery || cheque.status === 'with_agent')
  const followUpDue = !isTerminal(cheque.status) && !!cheque.nextActionDate && cheque.nextActionDate <= today
  const canEdit = role === 'admin' && !isTerminal(cheque.status)
  const receiptStage = cheque.status === 'bounced' || cheque.status === 'partial_cash'
  // every status this role may move the cheque to, direct or through other statuses (MoveHost does the move)
  const hasMoves = moveOptions({ allowedTo, pathTo }).length > 0
  const canRecordCash = receiptStage && allowedTo.some((s) => RECEIPT_ONLY.includes(s))

  // A reload brings the server's truth (and version) back into the draft.
  useEffect(() => {
    versionRef.current = Math.max(versionRef.current, cheque.version)
    setDraft(draftOf(cheque, lists.banks))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cheque])

  function endEdit() {
    setEditing(false)
    setActive(null)
    setFieldErr({})
    onEditingChange?.(false)
  }

  // Escape on a laptop = Done (a field sheet that is open takes the first Escape itself).
  useEffect(() => {
    if (!editing || active) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') endEdit()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, active])

  // The edit lock must also clear if this card unmounts mid-edit (filtered out, reloaded away).
  useEffect(() => () => {
    if (editingRef.current) onEditingChangeRef.current?.(false)
  }, [])

  function startEdit() {
    setEditing(true)
    onEditingChange?.(true)
    setFieldErr({})
    setActive(null)
    versionRef.current = cheque.version
    setDraft(draftOf(cheque, lists.banks))
    Promise.all([listBanks(true), listAgents(true), listParties()])
      .then(([banks, agents, parties]) => {
        setLists({ banks, agents, parties })
        setDraft((d) => (d.bankId === CURRENT_BANK ? { ...d, bankId: banks.find((b) => b.name === cheque.bank)?.id ?? CURRENT_BANK } : d))
      })
      .catch((e) => message.error(e instanceof Error ? e.message : 'Could not load banks and agents'))
  }

  /** Only what differs from the cheque as loaded goes into the patch. */
  async function patchFor(next: Draft): Promise<ChequePatch> {
    const p: ChequePatch = {}
    const startBank = lists.banks.find((b) => b.name === cheque.bank)?.id
    if (next.bankId && next.bankId !== CURRENT_BANK && next.bankId !== startBank) p.bankId = next.bankId
    if (normaliseName(next.party) !== normaliseName(cheque.party)) {
      const known = lists.parties.find((x) => normaliseName(x.name) === normaliseName(next.party))
      p.partyId = known ? known.id : await addParty({ name: next.party.trim() })
    }
    const no = normaliseChequeNo(next.chequeNo)
    if (no !== cheque.chequeNoNorm) p.chequeNo = no
    const paisa = BigInt(toPaisa(next.amount))
    if (paisa !== cheque.amountPaisa) p.amountPaisa = paisa
    if (next.receivedDate !== cheque.receivedDate) p.receivedDate = next.receivedDate
    if (next.maturityDate !== cheque.maturityDate) p.maturityDate = next.maturityDate
    if ((next.agentId ?? null) !== (cheque.agentId ?? null)) p.agentId = next.agentId ?? null
    if (next.note.trim() !== (cheque.note ?? '')) p.note = next.note.trim() === '' ? null : next.note.trim()
    return p
  }

  async function commitEdit(f: FieldId, change: Partial<Draft>) {
    const next = { ...draft, ...change }
    setDraft(next)
    setActive(null)
    const issue = draftIssues(next)[f]
    if (issue) {
      setFieldErr({ [f]: issue })
      return
    }
    setFieldErr({})
    setSavingField(f)
    try {
      const patch = await patchFor(next)
      if (Object.keys(patch).length === 0) return
      versionRef.current = await updateCheque(cheque.id, versionRef.current, patch)
      onChanged()
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not save'
      if (CONFLICT.test(msg)) {
        setFieldErr({ [f]: 'Changed by someone else, reloaded' })
        onChanged()
      } else setFieldErr({ [f]: msg })
    } finally {
      setSavingField(null)
    }
  }

  // ── swipe-left action tray ───────────────────────────────────────────
  const fgRef = useRef<HTMLDivElement>(null)
  const trayRef = useRef<HTMLDivElement>(null)
  const [x, setX] = useState(0)
  const xRef = useRef(0)
  const trayW = useRef(0)
  const mode = useRef<Mode>('idle')
  const startPt = useRef({ x: 0, y: 0, baseX: 0 })
  const holdTimer = useRef<number | undefined>(undefined)
  const tracker = useRef(new VelocityTracker())
  const cancelAnim = useRef<() => void>(() => {})

  const setXNow = useCallback((v: number) => {
    xRef.current = v
    setX(v)
  }, [])

  const snapTo = useCallback(
    (target: number, vx = 0) => {
      cancelAnim.current()
      const from = xRef.current
      const span = target - from
      if (Math.abs(span) < 0.5) return setXNow(target)
      cancelAnim.current = animateSpring(SPRINGS.snappy, Math.max(-12, Math.min(12, vx / span)), (t) => setXNow(from + span * t))
    },
    [setXNow],
  )

  useLayoutEffect(() => {
    trayW.current = trayRef.current?.offsetWidth ?? 0
  })

  // Scroll must stay native for vertical drags, but once a gesture is ours
  // the page must not scroll under it: a non-passive touchmove can cancel it.
  useEffect(() => {
    const el = fgRef.current
    if (!el) return
    const block = (e: TouchEvent) => {
      if (mode.current === 'swipe' || mode.current === 'wheel') e.preventDefault()
    }
    el.addEventListener('touchmove', block, { passive: false })
    return () => el.removeEventListener('touchmove', block)
  }, [])

  useEffect(() => () => {
    cancelAnim.current()
    window.clearTimeout(holdTimer.current)
  }, [])

  function openWheel(origin: { x: number; y: number } | null, drag: boolean) {
    if (!hasMoves) return
    navigator.vibrate?.(12)
    snapTo(0)
    setWheel({ origin, drag })
  }

  /** Pointers currently down on the card face: a second one is a pinch, never a hold or swipe. */
  const pointers = useRef(new Set<number>())

  function onPointerDown(e: React.PointerEvent) {
    pointers.current.add(e.pointerId)
    if (pointers.current.size > 1) {
      window.clearTimeout(holdTimer.current)
      if (mode.current === 'swipe') snapTo(0)
      mode.current = 'idle'
      return
    }
    if (e.button !== 0 || wheel || editing || locked) return
    cancelAnim.current()
    mode.current = 'pending'
    startPt.current = { x: e.clientX, y: e.clientY, baseX: xRef.current }
    tracker.current.reset()
    tracker.current.add(e.clientX, e.clientY)
    window.clearTimeout(holdTimer.current)
    if (hasMoves) {
      const at = { x: e.clientX, y: e.clientY }
      holdTimer.current = window.setTimeout(() => {
        if (mode.current !== 'pending') return
        mode.current = 'wheel'
        openWheel(at, true)
      }, HOLD_MS)
    }
  }

  function onPointerMove(e: React.PointerEvent) {
    const m = mode.current
    if (m === 'idle' || m === 'scroll' || m === 'wheel') return
    const dx = e.clientX - startPt.current.x
    const dy = e.clientY - startPt.current.y
    if (m === 'pending') {
      if (Math.hypot(dx, dy) < SLOP) return
      window.clearTimeout(holdTimer.current)
      if (Math.abs(dx) > Math.abs(dy)) {
        mode.current = 'swipe'
        fgRef.current?.setPointerCapture?.(e.pointerId)
      } else {
        mode.current = 'scroll'
        return
      }
    }
    tracker.current.add(e.clientX, e.clientY)
    const w = trayW.current
    let nx = startPt.current.baseX + dx
    // rubber-band past both ends
    if (nx > 0) nx = nx * 0.25
    if (nx < -w) nx = -w + (nx + w) * 0.25
    setXNow(nx)
  }

  /** A pointer that left or lost capture without a pointerup must not stay counted: a stale id would keep every later hold dead. */
  function forgetPointer(e: React.PointerEvent) {
    pointers.current.delete(e.pointerId)
  }

  function onPointerUp(e: React.PointerEvent) {
    pointers.current.delete(e.pointerId)
    window.clearTimeout(holdTimer.current)
    const m = mode.current
    mode.current = 'idle'
    if (m === 'swipe') {
      const { vx } = tracker.current.get()
      const w = trayW.current
      const open = vx < -500 || (vx <= 500 && xRef.current < -w / 2)
      snapTo(open ? -w : 0, vx)
    } else if (m === 'pending' && xRef.current !== 0) {
      snapTo(0) // tap on an open card closes the tray
    }
  }

  const actions: Action[] = [
    { key: 'remarks', label: 'Remarks', icon: <MessageOutlined />, bg: 'bg-blue', onClick: () => setRemarksOpen(true) },
    ...(canAssign
      ? [{
          key: 'assign',
          label: cheque.agentId ? 'Change agent' : 'Hand to agent',
          icon: <UserSwitchOutlined />,
          bg: 'bg-green-2',
          onClick: () => setAssignOpen(true),
        }]
      : []),
    ...(role === 'admin'
      ? [{ key: 'delete', label: 'Delete', icon: <DeleteOutlined />, bg: 'bg-red', onClick: () => confirmDeleteCheque(cheque, onChanged) }]
      : []),
    ...(canEdit ? [{ key: 'edit', label: 'Edit', icon: <EditOutlined />, bg: 'bg-muted', onClick: startEdit }] : []),
    ...(canRecordCash
      ? [{ key: 'cash', label: 'Record cash', icon: <DollarOutlined />, bg: 'bg-amber', onClick: () => setCashOpen(true) }]
      : []),
    ...(hasMoves
      ? [{ key: 'move', label: 'Move status', icon: <SwapOutlined />, bg: 'bg-green', onClick: () => openWheel(null, false) }]
      : []),
  ]

  const token = (
    <div className="w-44 overflow-hidden rounded-md border border-line bg-[#fbf8ee] shadow-card">
      <div className="px-2 pt-1.5">
        <BankBanner name={cheque.bank} color={cheque.bankColor} kind={cheque.bankKind} small />
      </div>
      <div className="px-2 py-1.5">
        <div className="truncate text-xs font-medium">{cheque.party}</div>
        <div className="font-mono text-sm font-bold">{formatNpr(Number(cheque.amountPaisa))}</div>
      </div>
    </div>
  )

  return (
    <div
      data-testid="cheque-widget"
      data-overdue={overdue}
      data-locked={locked || undefined}
      inert={locked}
      style={locked ? { opacity: 0.45 } : undefined}
      className={`relative overflow-hidden rounded-md border bg-ink shadow-card transition-opacity ${editing ? 'border-green-2' : 'border-line'}`}
    >
      <div
        ref={trayRef}
        data-testid="action-tray"
        className="absolute inset-y-0 right-0 flex"
        aria-label="Cheque actions"
        onFocus={() => snapTo(-trayW.current)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) snapTo(0)
        }}
      >
        {actions.map((a) => (
          <button
            key={a.key}
            type="button"
            tabIndex={editing ? -1 : undefined}
            onClick={() => {
              snapTo(0)
              a.onClick()
            }}
            className={`flex w-[62px] flex-col items-center justify-center gap-1 px-1 text-center text-[11px] font-semibold leading-tight text-white ${a.bg} active:brightness-90`}
          >
            <span className="text-lg" aria-hidden>
              {a.icon}
            </span>
            {a.label}
          </button>
        ))}
      </div>

      <div
        ref={fgRef}
        data-testid="card-face"
        data-editing={editing || undefined}
        className={`relative bg-[#fbf8ee] p-3 ${editing ? '' : 'select-none [-webkit-touch-callout:none]'}`}
        style={{ transform: `translateX(${x}px)`, touchAction: 'pan-y pinch-zoom' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={forgetPointer}
        onLostPointerCapture={forgetPointer}
        tabIndex={editing || locked || !hasMoves ? undefined : 0}
        aria-haspopup={hasMoves ? 'menu' : undefined}
        onKeyDown={(e) => {
          // Enter, Space or Shift+F10 on the focused card face (not on a control inside it) opens the menu
          if (!hasMoves || wheel || editing || locked || e.target !== e.currentTarget) return
          if (e.key === 'Enter' || e.key === ' ' || (e.key === 'F10' && e.shiftKey)) {
            e.preventDefault()
            openWheel(null, false)
          }
        }}
        onContextMenu={(e) => {
          e.preventDefault()
          // right-click (or the keyboard menu key) opens the same menu a long press does
          if (!hasMoves || wheel || editing || locked || mode.current === 'wheel') return
          window.clearTimeout(holdTimer.current)
          mode.current = 'idle'
          const fromKey = e.clientX === 0 && e.clientY === 0
          openWheel(fromKey ? null : { x: e.clientX, y: e.clientY }, false)
        }}
      >
        {overdue && (
          <div data-testid="overdue-stripe" className="absolute inset-y-0 left-0 z-10 w-1.5 bg-red" aria-hidden />
        )}
        {(() => {
          const flags = (overdue || recovery || matured) && (
            <div className="mt-0.5 flex flex-wrap items-center gap-1">
              {(overdue || recovery) && <span className="text-xs font-semibold text-red">BOUNCED</span>}
              {matured && (
                <Tag color="green" className="!m-0 !whitespace-normal !leading-snug" data-testid="matured-tag">
                  Matured: deposit or hand to agent
                </Tag>
              )}
            </div>
          )
          const statusTag = (
            <Tag color={colorFor(cheque.status)} icon={STATUS_ICONS[cheque.status]} className="!m-0">
              {labelFor(cheque.status)}
            </Tag>
          )
          const followUp = cheque.nextActionDate && !isTerminal(cheque.status) && (
            <div data-testid="follow-up" className={`mt-2 pl-1 text-xs ${followUpDue ? 'font-semibold text-red' : 'text-muted'}`}>
              Follow up: {formatAdAsBs(cheque.nextActionDate)}
              {followUpDue && ' (due)'}
            </div>
          )
          if (editing)
            return (
              <ChequeEditor
                draft={draft}
                banks={lists.banks}
                agents={lists.agents}
                parties={lists.parties}
                active={active}
                onActivate={(f) => {
                  setFieldErr({})
                  setActive(f)
                }}
                onCommit={(f, change) => void commitEdit(f, change)}
                errors={fieldErr}
                saving={savingField}
                canAddBank
                canAddAgent
                onBankAdded={(b) => setLists((l) => ({ ...l, banks: [...l.banks, b] }))}
                onAgentAdded={(a) => setLists((l) => ({ ...l, agents: [...l.agents, a] }))}
                fallback={{ bank: cheque.bank, bankColor: cheque.bankColor, bankKind: cheque.bankKind, agent: cheque.agent }}
                flags={flags}
                statusTag={statusTag}
                extra={followUp}
                corner={
                  <button
                    type="button"
                    data-testid="edit-done"
                    onClick={endEdit}
                    className="ml-1 inline-flex items-center gap-1 rounded-full bg-green px-2.5 py-1 text-xs font-semibold text-white active:brightness-90"
                  >
                    <CheckOutlined aria-hidden /> Done
                  </button>
                }
                footerRight={<span className="font-sans text-[10px] text-muted/80">tap a line to change it</span>}
              />
            )
          return (
            <ChequeFace
              v={{
                bank: cheque.bank,
                bankColor: cheque.bankColor,
                bankKind: cheque.bankKind,
                party: cheque.party,
                amountText: formatNpr(Number(cheque.amountPaisa)),
                chequeNo: cheque.chequeNoNorm,
                receivedDate: cheque.receivedDate,
                maturityDate: cheque.maturityDate,
                agent: cheque.agent,
                note: cheque.note,
              }}
              flags={flags}
              statusTag={statusTag}
              custody={(() => {
                const c = custodyOf(cheque)
                if (!c) return ' '
                return (
                  <span data-tone={c.tone} className={c.tone === 'missing' ? 'font-semibold text-red-700' : c.tone === 'held' ? 'font-medium text-ink' : undefined}>
                    {c.text}
                  </span>
                )
              })()}
              extra={followUp}
              footerRight={
                <span className="flex items-center gap-1">
                  <span className="font-sans text-[10px] text-muted/80" aria-hidden>
                    {hasMoves ? 'hold to move · ' : ''}swipe ← for actions
                  </span>
                  <button
                    type="button"
                    data-testid="more-actions"
                    aria-label="Show actions"
                    className="hidden h-5 w-6 items-center justify-center rounded text-base font-bold leading-none text-ink/70 hover:bg-line [@media(hover:hover)_and_(pointer:fine)]:flex"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => snapTo(xRef.current < 0 ? 0 : -trayW.current)}
                  >
                    ⋯
                  </button>
                </span>
              }
            />
          )
        })()}
      </div>

      {wheel && (
        <MoveHost
          cheque={cheque}
          spec={{ allowedTo, pathTo }}
          origin={wheel.origin}
          drag={wheel.drag}
          token={token}
          onFinished={(changed) => {
            setWheel(null)
            fgRef.current?.focus()
            if (changed) onChanged()
          }}
        />
      )}

      <Popup title="Remarks and follow-up" open={remarksOpen} onClose={() => setRemarksOpen(false)}>
        <RemarksPanel cheque={cheque} onChanged={onChanged} />
      </Popup>
      {canAssign && (
        <Popup
          title={cheque.status === 'with_agent' ? 'Cheque with agent' : 'Bounced cheque: hold or agent'}
          open={assignOpen}
          onClose={() => setAssignOpen(false)}
        >
          <AssignAgentPanel
            cheque={cheque}
            onDone={() => {
              setAssignOpen(false)
              onChanged()
            }}
          />
        </Popup>
      )}
      {canRecordCash && (
        <RecordCashModal
          cheque={cheque}
          open={cashOpen}
          onClose={() => setCashOpen(false)}
          onDone={() => {
            setCashOpen(false)
            onChanged()
          }}
        />
      )}
    </div>
  )
}

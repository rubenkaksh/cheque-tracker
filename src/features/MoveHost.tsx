import { useState, type ReactNode } from 'react'
import { Button, Form, Input, message } from 'antd'
import { moveChequePath, transitionCheque, type Cheque, type MoveOpts } from '../data/chequeRepo'
import { addDays } from '../data/chequeRepo'
import type { ChequeStatus } from '../data/transitions'
import { useAuth } from '../lib/auth'
import { todayKathmandu } from '../lib/bsdate'
import AgentActions, { actionTitle, type FormAction } from './AgentActions'
import AssignAgentPanel from './AssignAgentPanel'
import BsDateField from './BsDateField'
import Popup from './Popup'
import RecordCashModal from './RecordCashModal'
import StatusWheel from './StatusWheel'
import { isAction, menuEntries, type MenuKey } from './menu'
import { useStatusLabel } from './useStatusLabel'

/** What the current role may do with one cheque: direct moves and the multi-hop paths (transitions.ts). */
export interface MoveSpec {
  /** One-hop targets from allowed_transitions for the current role. */
  allowedTo: ChequeStatus[]
  /** Multi-hop targets, each with its full path (from first, target last). */
  pathTo?: Partial<Record<ChequeStatus, ChequeStatus[]>>
}

export interface MoveOption {
  status: ChequeStatus
  /** Statuses the cheque passes through on the way (multi-hop only). */
  via?: ChequeStatus[]
}

/** Statuses a cheque in these states leaves only by recording cash (money moves). */
const RECEIPT_STAGE: ChequeStatus[] = ['bounced', 'partial_cash', 'bad_debt']

/**
 * The menu entries for one cheque: every direct target plus every multi-hop target, in that order.
 * replaced is left out: it needs a new cheque number, so it has its own flow, not a menu pick.
 */
export function moveOptions(spec: MoveSpec): MoveOption[] {
  const direct: MoveOption[] = spec.allowedTo.filter((s) => s !== 'replaced').map((status) => ({ status }))
  const seen = new Set(direct.map((o) => o.status))
  const multi: MoveOption[] = []
  for (const [to, path] of Object.entries(spec.pathTo ?? {}) as [ChequeStatus, ChequeStatus[]][]) {
    if (!path || seen.has(to)) continue
    multi.push({ status: to, via: path.slice(1, -1) })
  }
  return [...direct, ...multi]
}

type Step =
  | { kind: 'wheel' }
  | { kind: 'cash'; full: boolean }
  | { kind: 'handover'; move: boolean }
  | { kind: 'action'; action: FormAction }
  | { kind: 'details'; to: ChequeStatus }

/** Targets that ask for a note (and, for a bounce, the follow-up date) before moving. */
const ASKS_DETAILS: ChequeStatus[] = ['bounced', 'bad_debt', 'party_flagged']

interface Props {
  cheque: Cheque
  spec: MoveSpec
  /** Where the press happened (viewport px); null centres the wheel. */
  origin: { x: number; y: number } | null
  /** The pressing finger is still down and keeps dragging. */
  drag: boolean
  token: ReactNode
  /** Done or cancelled: unmount me. changed = the cheque was moved (reload the list). */
  onFinished: (changed: boolean) => void
}

/**
 * Opens the status wheel for one cheque and carries a pick through to the end: a plain or multi-hop move,
 * the hand-over popup (with_agent), the cash form (partial / full cash by receipt), or a small
 * note / follow-up-date form for bounce, bad debt and party flag.
 */
export default function MoveHost({ cheque, spec, origin, drag, token, onFinished }: Props) {
  const [step, setStep] = useState<Step>({ kind: 'wheel' })
  const [saving, setSaving] = useState(false)
  const [form] = Form.useForm<{ note?: string; followUp?: string | null }>()
  const { role } = useAuth()
  const labelFor = useStatusLabel()
  const entries = menuEntries(cheque, role, spec)

  async function exec(to: ChequeStatus, opts?: MoveOpts) {
    setSaving(true)
    try {
      if (spec.pathTo?.[to] && !spec.allowedTo.includes(to)) await moveChequePath(cheque.id, to, cheque.version, opts)
      else await transitionCheque(cheque.id, to, cheque.version, opts)
      message.success(`${cheque.party}: moved to ${labelFor(to)}`)
      onFinished(true)
    } catch (e) {
      message.error(e instanceof Error ? e.message : 'Could not move cheque')
      onFinished(true) // the list reloads: the server's truth, whatever happened
    } finally {
      setSaving(false)
    }
  }

  function pick(to: MenuKey) {
    if (isAction(to)) {
      return setStep(to === 'handover' ? { kind: 'handover', move: false } : { kind: 'action', action: to })
    }
    if (to === 'with_agent') return setStep({ kind: 'handover', move: true })
    if (to === 'partial_cash') return setStep({ kind: 'cash', full: false })
    if (to === 'closed_full_cash' && RECEIPT_STAGE.includes(cheque.status)) return setStep({ kind: 'cash', full: true })
    // a New cheque marked Full takes no amount, only an optional note
    const fullFromNew = to === 'closed_full_cash' && cheque.status === 'with_agent' && spec.allowedTo.includes(to)
    if (fullFromNew || ASKS_DETAILS.includes(to)) return setStep({ kind: 'details', to })
    void exec(to)
  }

  const via: Partial<Record<MenuKey, ChequeStatus[]>> = {}
  for (const o of entries) if (o.via?.length) via[o.key] = o.via

  const detailsTo = step.kind === 'details' ? step.to : null
  return (
    <>
      {step.kind === 'wheel' && (
        <StatusWheel
          options={entries.map((o) => o.key)}
          via={via}
          origin={origin}
          dragFromStart={drag}
          token={token}
          onPick={pick}
          onClose={() => onFinished(false)}
        />
      )}
      <Popup title="Hand to agent" open={step.kind === 'handover'} onClose={() => onFinished(false)}>
        <AssignAgentPanel
          cheque={cheque}
          moveTo={step.kind === 'handover' && step.move ? 'with_agent' : undefined}
          onDone={() => onFinished(true)}
        />
      </Popup>
      <Popup
        title={step.kind === 'action' ? actionTitle(step.action) : ''}
        open={step.kind === 'action'}
        onClose={() => onFinished(false)}
      >
        {step.kind === 'action' && <AgentActions cheque={cheque} action={step.action} onDone={() => onFinished(true)} />}
      </Popup>
      <RecordCashModal
        cheque={cheque}
        full={step.kind === 'cash' && step.full}
        open={step.kind === 'cash'}
        onClose={() => onFinished(false)}
        onDone={() => onFinished(true)}
      />
      <Popup
        title={detailsTo ? `Move to ${labelFor(detailsTo)}` : ''}
        open={detailsTo !== null}
        onClose={() => onFinished(false)}
      >
        {detailsTo && (
          <Form
            form={form}
            layout="vertical"
            data-testid="move-details"
            initialValues={{ note: '', followUp: detailsTo === 'bounced' ? addDays(todayKathmandu(), 7) : null }}
            onFinish={(v) =>
              void exec(detailsTo, {
                note: v.note?.trim() || undefined,
                nextActionDate: detailsTo === 'bounced' && v.followUp ? v.followUp : undefined,
              })
            }
          >
            {detailsTo === 'bounced' && (
              <Form.Item label="Follow up on" name="followUp">
                <BsDateField label="Follow up on" min={todayKathmandu()} />
              </Form.Item>
            )}
            <Form.Item label={detailsTo === 'party_flagged' ? 'Reason (optional)' : 'Note (optional)'} name="note">
              <Input.TextArea rows={3} maxLength={500} showCount />
            </Form.Item>
            <Button type="primary" htmlType="submit" loading={saving}>
              Move to {labelFor(detailsTo)}
            </Button>
          </Form>
        )}
      </Popup>
    </>
  )
}

import { useCallback, useEffect, useRef, useState } from 'react'
import { BankOutlined, RollbackOutlined, WalletOutlined } from '@ant-design/icons'
import { Alert, Button, Form, Input, Spin, message } from 'antd'
import { listReceipts, recordReceipt, reverseReceipt, type Cheque, type Receipt, type ReceiptMethod } from '../data/chequeRepo'
import { useAuth } from '../lib/auth'
import { formatAdAsBs } from '../lib/bsdate'
import { formatNpr, toPaisa } from '../lib/money'

const METHODS: Record<ReceiptMethod, { label: string; icon: typeof WalletOutlined }> = {
  cash: { label: 'Cash', icon: WalletOutlined },
  bank_transfer: { label: 'Bank transfer', icon: BankOutlined },
}

const npr = (paisa: bigint) => formatNpr(Number(paisa))
const signed = (paisa: bigint) => (paisa < 0n ? `- ${npr(-paisa)}` : `+ ${npr(paisa)}`)
/** 150000n -> "1500", 150050n -> "1500.50" */
const rupees = (paisa: bigint) => (paisa % 100n === 0n ? `${paisa / 100n}` : `${paisa / 100n}.${String(paisa % 100n).padStart(2, '0')}`)
const atLeastZero = (paisa: bigint) => (paisa > 0n ? paisa : 0n)
// record_receipt's accepted statuses, plus Full cash (the reversal takes it back to Partial cash first)
const TAKES_PAYMENT = ['with_agent', 'deposited', 'bounced', 'partial_cash', 'bad_debt', 'closed_full_cash']
const messageOf = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback)

function Entry({ r, left }: { r: Receipt; left: bigint }) {
  return (
    <>
      <div className="text-xs text-muted">
        {formatAdAsBs(r.receivedOn)} · by {r.actor ?? 'System'}
      </div>
      {r.note && <div className="whitespace-pre-wrap">{r.note}</div>}
      <div className="text-xs text-muted">remaining {npr(left)}</div>
    </>
  )
}

interface FixValues {
  amount: string
  reason: string
}

interface FixProps {
  cheque: Cheque
  payment: Receipt
  /** The most the right amount can be: what is still owed once the wrong payment is taken back. */
  limit: bigint
  onClose: () => void
  /** Something changed (or may have): reload. `lost` = the old payment is gone and the new one was not saved. */
  onSaved: (lost?: string) => void
}

function FixForm({ cheque, payment, limit, onClose, onSaved }: FixProps) {
  const [form] = Form.useForm<FixValues>()
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const canCorrect = TAKES_PAYMENT.includes(cheque.status)

  async function save(correct: boolean) {
    setError(null)
    let reason: string
    try {
      reason = (await form.validateFields(['reason'])).reason.trim()
    } catch {
      return
    }
    // check the new amount BEFORE reversing: a refused amount must leave the old payment in place
    let paisa = 0n
    if (correct) {
      try {
        paisa = BigInt(toPaisa(String(form.getFieldValue('amount') ?? '')))
      } catch {
        paisa = 0n
      }
      if (paisa <= 0n) return setError('Enter an amount above 0 with at most 2 decimals')
      if (paisa > limit) return setError(`The amount cannot be more than ${npr(limit)}`)
    }
    setSaving(true)
    try {
      await reverseReceipt(payment.id, cheque.version, reason)
    } catch (e) {
      setSaving(false)
      setError(messageOf(e, 'Could not remove the payment'))
      onSaved()
      return
    }
    if (correct) {
      try {
        await recordReceipt({ chequeId: cheque.id, amountPaisa: paisa, method: payment.method, receivedOn: payment.receivedOn, note: reason })
      } catch (e) {
        const lost = `The old payment was removed, but the new one was not saved: ${messageOf(e, 'unknown error')}`
        message.error(lost, 8)
        onClose()
        onSaved(lost)
        return
      }
    }
    message.success(correct ? 'Payment corrected' : 'Payment removed')
    onClose()
    onSaved()
  }

  return (
    <Form<FixValues> form={form} name={`fix-${payment.id}`} layout="vertical" className="!mt-2" initialValues={{ amount: rupees(payment.amountPaisa), reason: '' }}>
      {error && <Alert type="error" showIcon message={error} className="mb-2" data-testid="fix-error" />}
      {canCorrect ? (
        <Form.Item label="Correct amount (NPR)" name="amount" className="!mb-2">
          <Input inputMode="decimal" />
        </Form.Item>
      ) : (
        <div className="mb-2 text-sm text-muted">This cheque cannot take a new payment in its current status, so the payment can only be removed.</div>
      )}
      <Form.Item label="Reason" name="reason" className="!mb-3" rules={[{ required: true, whitespace: true, message: 'Write why the payment is wrong' }]}>
        <Input maxLength={500} />
      </Form.Item>
      <div className="flex flex-wrap gap-2">
        {canCorrect && (
          <Button type="primary" loading={saving} onClick={() => void save(true)}>
            Save correction
          </Button>
        )}
        <Button danger icon={<RollbackOutlined aria-hidden />} disabled={saving} onClick={() => void save(false)}>
          Remove payment
        </Button>
        <Button type="text" disabled={saving} onClick={onClose}>
          Cancel
        </Button>
      </div>
    </Form>
  )
}

/** The payments of one cheque, oldest first, with what is still owed. Renders nothing when there are none. */
export default function ClearanceHistory({ cheque, onChanged }: { cheque: Cheque; onChanged: () => void }) {
  const { role } = useAuth()
  const [items, setItems] = useState<Receipt[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [lost, setLost] = useState<string | null>(null)
  const [fixing, setFixing] = useState<string | null>(null)
  const latest = useRef(0)

  const load = useCallback(async () => {
    const run = ++latest.current
    setError(null)
    try {
      const rows = await listReceipts(cheque.id)
      if (run === latest.current) setItems(rows)
    } catch (e) {
      if (run === latest.current) setError(messageOf(e, 'Could not load payments'))
    }
  }, [cheque.id])

  useEffect(() => {
    void load()
    // version: a payment or edit elsewhere reloads the cheque, so the payments reload with it
  }, [load, cheque.version])

  if (error)
    return (
      <Alert
        type="error"
        showIcon
        message={error}
        className="mb-4"
        action={
          <Button size="small" onClick={() => void load()}>
            Retry
          </Button>
        }
      />
    )
  if (items === null)
    return (
      <div className="mb-4" data-testid="clearance-loading">
        <Spin aria-label="Loading payments" />
      </div>
    )
  if (items.length === 0) return null

  const paid = items.reduce((a, r) => a + r.amountPaisa, 0n)
  const settled = cheque.status === 'closed_full_cash' || cheque.status === 'replaced'
  const remaining = settled ? 0n : atLeastZero(cheque.amountPaisa - paid)

  // each reversal sits under the payment it takes back; "remaining" runs down in the order shown
  const ids = new Set(items.map((r) => r.id))
  let net = 0n
  const after = (r: Receipt) => {
    net += r.amountPaisa
    return atLeastZero(cheque.amountPaisa - net)
  }
  const entries = items
    .filter((r) => !r.reversesId || !ids.has(r.reversesId))
    .map((p) => {
      const left = after(p)
      const undo = items.find((r) => r.reversesId === p.id)
      return { p, left, undo, undoLeft: undo ? after(undo) : 0n }
    })

  return (
    <section data-testid="clearance-history" aria-label="Payments" className="mb-4 border-b border-line pb-3">
      <h3 className="mb-2 text-sm font-semibold">Payments</h3>
      {lost && <Alert type="error" showIcon message={lost} className="mb-2" data-testid="correction-lost" />}
      <dl className="mb-3 grid grid-cols-[1fr_auto] gap-x-3 text-sm">
        <dt>Cheque amount</dt>
        <dd className="m-0 text-right font-mono" data-testid="clearance-amount">{npr(cheque.amountPaisa)}</dd>
        <dt>Paid so far</dt>
        <dd className="m-0 text-right font-mono" data-testid="clearance-paid">{npr(atLeastZero(paid))}</dd>
        <dt className="font-semibold">Remaining</dt>
        <dd className="m-0 text-right font-mono font-semibold" data-testid="clearance-remaining">{npr(remaining)}</dd>
      </dl>
      <ol className="flex flex-col gap-2">
        {entries.map(({ p, left, undo, undoLeft }) => {
          const { label, icon: Icon } = METHODS[p.method]
          return (
            <li key={p.id} data-testid="payment" className="rounded border border-line p-2 text-sm">
              <div className="flex items-center justify-between gap-2">
                <div className={undo ? 'line-through text-muted' : undefined} data-testid="payment-amount">
                  <Icon className="mr-1.5" />
                  <span className="font-mono font-medium">{signed(p.amountPaisa)}</span> · {label}
                </div>
                {role === 'admin' && cheque.status !== 'replaced' && !undo && !p.reversesId && fixing !== p.id && (
                  <Button size="small" onClick={() => setFixing(p.id)}>
                    Fix
                  </Button>
                )}
              </div>
              <Entry r={p} left={left} />
              {undo && (
                <div data-testid="reversal" className="mt-2 border-l-2 border-line pl-2">
                  <div>
                    <RollbackOutlined className="mr-1.5" />
                    <span className="font-mono font-medium">{signed(undo.amountPaisa)}</span> · Reversed
                  </div>
                  <Entry r={undo} left={undoLeft} />
                </div>
              )}
              {fixing === p.id && !undo && (
                <FixForm
                  cheque={cheque}
                  payment={p}
                  limit={remaining + p.amountPaisa}
                  onClose={() => setFixing(null)}
                  onSaved={(msg) => {
                    setLost(msg ?? null)
                    void load()
                    onChanged()
                  }}
                />
              )}
            </li>
          )
        })}
      </ol>
    </section>
  )
}

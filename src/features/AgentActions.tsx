import { useEffect, useState, type ReactNode } from 'react'
import { Alert, Button, Form, Input, InputNumber, Select, message } from 'antd'
import {
  addDays,
  addMonths,
  addRemark,
  getBalance,
  listBanks,
  partPaidNewCheque,
  postponeCheque,
  returnCheque,
  type Bank,
  type Cheque,
  type ReceiptMethod,
} from '../data/chequeRepo'
import { formatAdAsBs, todayKathmandu } from '../lib/bsdate'
import { formatNpr, toPaisa } from '../lib/money'
import { normaliseChequeNo } from '../lib/validation'
import BsDateField from './BsDateField'
import { ACTION_META, type MenuAction } from './menu'
import { useStatusLabel } from './useStatusLabel'

/** The menu actions that have their own small form (handover uses AssignAgentPanel). */
export type FormAction = Exclude<MenuAction, 'handover'>

export const actionTitle = (a: FormAction): string => ACTION_META[a].label

interface Props {
  cheque: Cheque
  action: FormAction
  onDone: () => void
}

export default function AgentActions(props: Props) {
  if (props.action === 'return') return <ReturnForm {...props} />
  if (props.action === 'newcheque') return <NewChequeForRest {...props} />
  return <FollowUpForm {...props} />
}

/** Runs one save: shows the server's reason when it refuses. */
function useSave(onDone: () => void) {
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  async function save(run: () => Promise<string>) {
    setError(null)
    setSaving(true)
    try {
      message.success(await run())
      onDone()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save')
    } finally {
      setSaving(false)
    }
  }
  return { error, setError, saving, save }
}

function Shell({ cheque, error, children }: { cheque: Cheque; error: string | null; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="text-sm text-muted">
        {cheque.party}, cheque {cheque.chequeNoNorm}.
      </div>
      {error && <Alert type="error" showIcon message={error} />}
      {children}
    </div>
  )
}

function ReturnForm({ cheque, onDone }: Props) {
  const { error, saving, save } = useSave(onDone)
  const [note, setNote] = useState('')
  return (
    <Shell cheque={cheque} error={error}>
      <div className="text-sm">
        The cheque goes back to the office and leaves the agent.
        {cheque.status !== 'with_agent' && ' It stays on the bounced list.'}
      </div>
      <Input.TextArea aria-label="Note" placeholder="Note (optional)" rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      <Button
        type="primary"
        icon={ACTION_META.return.icon}
        loading={saving}
        onClick={() =>
          void save(async () => {
            await returnCheque(cheque.id, cheque.version, note.trim() || undefined)
            return `${cheque.party}: returned to the office`
          })
        }
      >
        Return to office
      </Button>
    </Shell>
  )
}

/** Follow up, new date (the cheque date moves; a bounced cheque goes back to New) and New follow up (a bounced one gets a date and a remark). */
function FollowUpForm({ cheque, action, onDone }: Props) {
  const moves = action === 'followup'
  const labelFor = useStatusLabel()
  const back = cheque.status === 'bounced' ? ` and the cheque goes back to ${labelFor('with_agent')}` : ''
  const { error, setError, saving, save } = useSave(onDone)
  const today = todayKathmandu()
  const written = cheque.originalMaturityDate ?? cheque.maturityDate
  const last = addMonths(written, 6)
  const tomorrow = addDays(today, 1)
  const [date, setDate] = useState<string | null>(null)
  const [note, setNote] = useState('')

  function submit() {
    if (!date) return setError('Pick the follow up date')
    if (date <= today) return setError('The new date must be after today')
    if (moves && date < written) return setError(`The new date cannot be before the cheque date ${formatAdAsBs(written)}`)
    if (moves && date > last) {
      return setError(`The bank will not honour this cheque after ${formatAdAsBs(last)}; take a new cheque instead`)
    }
    if (!moves && !note.trim()) return setError('Write what was agreed')
    void save(async () => {
      if (moves) await postponeCheque(cheque.id, cheque.version, date, note.trim() || undefined)
      else await addRemark(cheque.id, note.trim(), date)
      return `${cheque.party}: follow up ${formatAdAsBs(date)}`
    })
  }

  return (
    <Shell cheque={cheque} error={error}>
      <div className="text-sm">
        {moves ? `The date you pick becomes the new cheque date${back} (bank limit ${formatAdAsBs(last)}).` : 'The cheque stays bounced.'}
      </div>
      <BsDateField label="Follow up date" value={date} onChange={setDate} min={moves && written > tomorrow ? written : tomorrow} max={moves ? last : undefined} />
      <Input.TextArea aria-label="Note" placeholder={moves ? 'Note (optional)' : 'Note'} rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      <Button type="primary" icon={ACTION_META[action].icon} loading={saving} onClick={submit}>
        Save follow up
      </Button>
    </Shell>
  )
}

interface RestValues {
  amount?: string | null
  method: ReceiptMethod
  receivedOn: string | null
  chequeNo: string
  date: string | null
  bankId?: string
  note?: string
}

const paisaOf = (v: string | null | undefined): bigint | null => {
  if (v === undefined || v === null || v === '') return 0n
  try {
    return /^0+(\.0+)?$/.test(v) ? 0n : BigInt(toPaisa(v))
  } catch {
    return null
  }
}

/** Part paid now, the rest on a new cheque: one save closes the old cheque and files the new one. */
function NewChequeForRest({ cheque, onDone }: Props) {
  const { error, setError, saving, save } = useSave(onDone)
  const [form] = Form.useForm<RestValues>()
  const [balance, setBalance] = useState<bigint | null>(null)
  const [banks, setBanks] = useState<Bank[]>([])
  const amount = Form.useWatch('amount', form)
  const today = todayKathmandu()
  const paid = paisaOf(amount)
  const rest = balance !== null && paid !== null && paid < balance ? balance - paid : null

  useEffect(() => {
    let live = true
    getBalance(cheque.id)
      .then((b) => live && setBalance(b))
      .catch((e) => live && setError(e instanceof Error ? e.message : 'Could not load the balance'))
    listBanks()
      .then((list) => {
        if (!live) return
        setBanks(list)
        const own = list.find((b) => b.name === cheque.bank)
        if (own && !form.getFieldValue('bankId')) form.setFieldValue('bankId', own.id)
      })
      .catch((e) => live && setError(e instanceof Error ? e.message : 'Could not load banks'))
    return () => {
      live = false
    }
  }, [cheque.id, cheque.bank, form, setError])

  function submit(v: RestValues) {
    const now = paisaOf(v.amount)
    if (balance === null) return setError('The balance is still loading')
    if (now === null) return setError('Amount must be a rupee amount with at most 2 decimals')
    if (cheque.status === 'bounced' && now === 0n) return setError('Enter what was paid now')
    if (now >= balance) return setError(`The amount paid now must be less than ${formatNpr(Number(balance))}`)
    const chequeNo = normaliseChequeNo(v.chequeNo)
    if (!/^[A-Z0-9]{4,20}$/.test(chequeNo)) return setError('Cheque number must be 4 to 20 letters or digits')
    if (!v.date) return setError('Pick the date on the new cheque')
    void save(async () => {
      const ref = await partPaidNewCheque({
        chequeId: cheque.id,
        version: cheque.version,
        amountPaisa: now,
        method: v.method,
        receivedOn: v.receivedOn ?? today,
        newChequeNo: chequeNo,
        newMaturityDate: v.date!,
        newBankId: v.bankId,
        note: v.note?.trim() || undefined,
      })
      return `${cheque.party}: new cheque ${ref} for ${formatNpr(Number(balance - now))}`
    })
  }

  return (
    <Shell cheque={cheque} error={error}>
      <Form<RestValues>
        form={form}
        layout="vertical"
        data-testid="new-cheque-rest"
        initialValues={{ method: 'cash', receivedOn: today, chequeNo: '', date: null, note: '' }}
        onFinish={submit}
      >
        <Form.Item label="Amount paid now (NPR)" name="amount">
          <InputNumber<string> stringMode min="0" step="0.01" precision={2} className="!w-full" />
        </Form.Item>
        <div className="mb-4 rounded border border-line p-2 text-sm" data-testid="rest-amount">
          Outstanding {balance === null ? '…' : formatNpr(Number(balance))}. New cheque amount:{' '}
          <strong>{rest === null ? '—' : formatNpr(Number(rest))}</strong>
        </div>
        <Form.Item label="Method" name="method">
          <Select options={[{ value: 'cash', label: 'Cash' }, { value: 'bank_transfer', label: 'Bank transfer' }]} />
        </Form.Item>
        <Form.Item label="Date received" name="receivedOn">
          <BsDateField label="Date received" max={today} />
        </Form.Item>
        <Form.Item label="New cheque number" name="chequeNo">
          <Input autoComplete="off" />
        </Form.Item>
        <Form.Item label="New cheque date" name="date">
          <BsDateField label="New cheque date" min={today} max={addMonths(today, 12)} />
        </Form.Item>
        <Form.Item label="Bank" name="bankId">
          <Select placeholder={cheque.bank} options={banks.map((b) => ({ value: b.id, label: b.name }))} />
        </Form.Item>
        <Form.Item label="Note (optional)" name="note">
          <Input.TextArea rows={2} maxLength={500} />
        </Form.Item>
        <Button type="primary" htmlType="submit" icon={ACTION_META.newcheque.icon} loading={saving}>
          Save new cheque
        </Button>
      </Form>
    </Shell>
  )
}

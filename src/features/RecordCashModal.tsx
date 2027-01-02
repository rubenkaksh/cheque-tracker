import DataViewState from './DataViewState'
import { useEffect, useState } from 'react'
import { Alert, Form, Input, InputNumber, Modal, Select, message } from 'antd'
import { getBalance, listAgents, recordReceipt, type Agent, type Cheque, type ReceiptMethod } from '../data/chequeRepo'
import { todayKathmandu } from '../lib/bsdate'
import { useAuth } from '../lib/auth'
import BsDateField from './BsDateField'
import { formatNpr, toPaisa } from '../lib/money'

interface Values {
  amount?: string | number | null
  method: ReceiptMethod
  date: string | null
  note?: string
  collectedBy?: string
}

const METHODS: { value: ReceiptMethod; label: string }[] = [
  { value: 'cash', label: 'Cash' },
  { value: 'bank_transfer', label: 'Bank transfer' },
]

interface Props {
  cheque: Cheque
  open: boolean
  /** Paid in full: the amount is the outstanding balance, nothing to type. */
  full?: boolean
  onClose: () => void
  onDone: () => void
}

export default function RecordCashModal({ cheque, open, full = false, onClose, onDone }: Props) {
  const { role } = useAuth()
  const [agents, setAgents] = useState<Agent[]>([])
  const [form] = Form.useForm<Values>()
  const [balance, setBalance] = useState<bigint | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [balanceError, setBalanceError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    if (!open) return
    let alive = true
    setError(null)
    setBalance(null)
    setBalanceError(null)
    getBalance(cheque.id)
      .then((b) => {
        if (!alive) return
        setBalance(b)
        if (full) form.setFieldValue('amount', `${b / 100n}.${String(b % 100n).padStart(2, '0')}`)
      })
      .catch((e: unknown) => { if (alive) setBalanceError(e instanceof Error ? e.message : 'Could not load balance') })
    return () => {
      alive = false
    }
  }, [open, cheque.id, full, form, reload])

  useEffect(() => {
    if (!open || role !== 'admin') return
    let alive = true
    listAgents().then(a => { if (alive) setAgents(a) }).catch(e => {
      if (alive) setError(e instanceof Error ? e.message : 'Could not load agents')
    })
    return () => { alive = false }
  }, [open, role])

  async function onFinish(v: Values) {
    setError(null)
    let paisa: bigint
    try {
      paisa = BigInt(toPaisa(String(v.amount ?? '')))
    } catch {
      setError('Amount must be a positive rupee amount with at most 2 decimals')
      return
    }
    if (balance !== null && paisa > balance) {
      setError(`Amount exceeds the outstanding balance of ${formatNpr(Number(balance))}`)
      return
    }
    setSaving(true)
    try {
      await recordReceipt({
        chequeId: cheque.id,
        amountPaisa: paisa,
        method: v.method,
        collectedBy: v.collectedBy,
        receivedOn: v.date ?? todayKathmandu(),
        note: v.note?.trim() || undefined,
      })
      message.success(`${cheque.party}: received ${formatNpr(Number(paisa))}`)
      form.resetFields()
      onDone()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not record receipt')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      title={full ? 'Paid in full' : 'Record cash'}
      open={open}
      onCancel={onClose}
      onOk={() => form.submit()}
      okText="Record"
      confirmLoading={saving}
      okButtonProps={{ disabled: balance === null }}
      destroyOnHidden
    >
      <div className="mb-3 text-sm text-muted" data-testid="receipt-balance">
        {cheque.party}, cheque {cheque.chequeNoNorm}.{' '}
        {balance !== null && <>Outstanding: {formatNpr(Number(balance))}</>}
      </div>
      {balanceError ? <DataViewState kind="error" title="Couldn’t load balance" detail={balanceError} onRetry={() => setReload((n) => n + 1)} /> : balance === null ? <DataViewState kind="loading" title="Loading balance" /> : null}
      {error && <Alert type="error" showIcon message={error} className="mb-3" />}
      <Form<Values>
        form={form}
        layout="vertical"
        initialValues={{ method: 'cash', date: todayKathmandu(), note: '' }}
        onFinish={onFinish}
      >
        <Form.Item label="Amount (NPR)" name="amount" required rules={[{ required: true, message: 'Amount is required' }]}>
          <InputNumber<string> stringMode min="0" step="0.01" precision={2} className="!w-full" readOnly={full} />
        </Form.Item>
        <Form.Item label="Method" name="method" required>
          <Select options={METHODS} />
        </Form.Item>
        <Form.Item label="Date received" name="date" required>
          <BsDateField label="Date received" />
        </Form.Item>
        {role === 'admin' && (
          <Form.Item label="Collected by" name="collectedBy" extra="Leave blank for office collections.">
            <Select allowClear placeholder="Office" options={agents.map(a => ({ value: a.id, label: a.name }))} />
          </Form.Item>
        )}
        <Form.Item label="Note" name="note">
          <Input.TextArea rows={2} maxLength={500} />
        </Form.Item>
      </Form>
    </Modal>
  )
}

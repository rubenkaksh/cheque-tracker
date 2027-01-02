import DataViewState from './DataViewState'
import { useCallback, useEffect, useState } from 'react'
import { Alert, Button, Form, Input, Select, Switch, Table } from 'antd'
import { DeleteOutlined, EditOutlined } from '@ant-design/icons'
import { confirmDeleteUnused } from './confirmDelete'
import { deleteBank, listBanks, setBankActive, updateBank, type Bank, type BankKind } from '../data/chequeRepo'
import { BANK_PALETTE, bankColor } from '../lib/bankColors'
import BankKindIcon from './cheque/BankKindIcon'
import Popup from './Popup'
import MergeBankPanel from './MergeBankPanel'
import { useAuth } from '../lib/auth'
import QuickAddBank from './QuickAddBank'

interface EditValues {
  name?: string
  kind?: BankKind
  color?: string
}

/** The palette as round swatches; tints the bank name on every cheque. */
function ColorSwatches({ value, onChange }: { value?: string; onChange?: (c: string) => void }) {
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Bank colour">
      {BANK_PALETTE.map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={value === c}
          aria-label={`Colour ${c}`}
          onClick={() => onChange?.(c)}
          className={`h-8 w-8 rounded-full border-2 ${value === c ? 'border-ink ring-2 ring-offset-2 ring-ink/30' : 'border-white'}`}
          style={{ background: c }}
        />
      ))}
    </div>
  )
}

function EditBankForm({ bank, onSaved, onCancel }: { bank: Bank; onSaved: () => void; onCancel: () => void }) {
  const [form] = Form.useForm<EditValues>()
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function onFinish(v: EditValues) {
    setError(null)
    setSaving(true)
    try {
      await updateBank(bank.id, {
        name: (v.name ?? '').trim(),
        kind: v.kind ?? 'bank',
        ...(v.color && v.color !== bank.color ? { color: v.color } : {}),
      })
      onSaved()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update bank')
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      {error && <Alert type="error" showIcon message={error} className="mb-4" />}
    <Form<EditValues>
      name="editBank"
      form={form}
      layout="vertical"
      initialValues={{ name: bank.name, kind: bank.kind ?? 'bank', color: bank.color ?? bankColor(bank.name) }}
      onFinish={onFinish}
    >
      <Form.Item
        label="Bank name"
        name="name"
        rules={[{ required: true, whitespace: true, message: 'Bank name is required' }]}
      >
        <Input />
      </Form.Item>
      <Form.Item label="Kind" name="kind" rules={[{ required: true }]}>
        <Select
          options={[
            { value: 'bank', label: 'Bank' },
            { value: 'saccos', label: 'SACCOS' },
          ]}
        />
      </Form.Item>
      <Form.Item label="Colour (bank name on cheques)" name="color">
        <ColorSwatches />
      </Form.Item>
      <Form.Item noStyle shouldUpdate>
        {({ getFieldValue }) => (
          <div className="mb-4 rounded border border-line bg-[#fbf8ee] px-3 py-2">
            <span
              className="font-display text-[13px] font-extrabold uppercase tracking-[0.12em]"
              style={{ color: getFieldValue('color') }}
            >
              {getFieldValue('name') || bank.name}
            </span>
          </div>
        )}
      </Form.Item>
      <div className="flex gap-2">
        <Button type="primary" htmlType="submit" loading={saving}>
          Save bank
        </Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </Form>
    </>
  )
}

export default function BanksPage() {
  const { role } = useAuth()
  const canMerge = role === 'admin' && import.meta.env.VITE_BANK_MERGE === 'on'
  const [merging, setMerging] = useState<Bank | null>(null)
  const [banks, setBanks] = useState<Bank[]>([])
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState<Bank | null>(null)

  const reload = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setBanks(await listBanks(true))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load banks')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void reload()
  }, [reload])

  async function toggle(b: Bank, active: boolean) {
    setError(null)
    try {
      await setBankActive(b.id, active)
      await reload()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update bank')
    }
  }

  return (
    <div className="mx-auto max-w-3xl p-3 sm:p-6">
      <h2 className="mb-4 font-display text-2xl font-bold">Banks</h2>
      <div className="mb-6">
        <QuickAddBank onCreated={() => void reload()} />
      </div>
      {loading ? <DataViewState kind="loading" title="Loading banks" /> :
        error ? <DataViewState kind="error" title="Couldn’t load banks" detail={error} onRetry={() => void reload()} /> :
        banks.length === 0 ? <DataViewState kind="empty" title="No banks yet" detail="Add one using the form above." /> :
        <Table<Bank>
        rowKey="id"
        size="small"
        pagination={false}
        dataSource={banks}
        scroll={{ x: true }}
        columns={[
          {
            title: 'Name',
            dataIndex: 'name',
            render: (n: string, b) => (
              <span className="inline-flex items-center gap-2">
                <BankKindIcon kind={b.kind} className="h-5 w-5" style={{ color: bankColor(n, b.color) }} />
                <span className="font-semibold" style={{ color: bankColor(n, b.color) }}>
                  {n}
                </span>
              </span>
            ),
          },
          { title: 'Kind', dataIndex: 'kind', render: (k: string | null) => (k === 'saccos' ? 'SACCOS' : k === 'bank' ? 'Bank' : '') },
          {
            title: 'Active',
            dataIndex: 'active',
            render: (a: boolean, b) => (
              <Switch checked={a} aria-label={`Active ${b.name}`} onChange={(c) => void toggle(b, c)} />
            ),
          },
          {
            title: '',
            key: 'edit',
            render: (_: unknown, b) => (
              <div className="flex justify-end gap-1">
                {canMerge && b.active !== false && <Button size="small" onClick={() => setMerging(b)}>Merge into…</Button>}
                <Button size="small" icon={<EditOutlined />} aria-label={`Edit ${b.name}`} onClick={() => setEditing(b)}>
                  Edit
                </Button>
                <Button
                  size="small"
                  type="text"
                  danger
                  icon={<DeleteOutlined />}
                  aria-label={`Delete ${b.name}`}
                  onClick={() =>
                    void confirmDeleteUnused({
                      kind: 'bank',
                      name: b.name,
                      instead: 'Switch it off instead: it then stops appearing for new cheques.',
                      remove: () => deleteBank(b.id),
                      onDone: () => void reload(),
                    })
                  }
                />
              </div>
            ),
          },
        ]}
      />}
      <Popup title={`Merge ${merging?.name ?? 'bank'}`} open={merging !== null} onClose={() => setMerging(null)}>
        {merging && <MergeBankPanel key={merging.id} source={merging} banks={banks} onCancel={() => setMerging(null)}
          onDone={() => { setMerging(null); void reload() }} />}
      </Popup>
      <Popup title="Edit bank" open={editing !== null} onClose={() => setEditing(null)}>
        {editing && (
          <EditBankForm
            bank={editing}
            onCancel={() => setEditing(null)}
            onSaved={() => {
              setEditing(null)
              void reload()
            }}
          />
        )}
      </Popup>
    </div>
  )
}

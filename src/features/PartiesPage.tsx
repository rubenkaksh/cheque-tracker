import DataViewState from './DataViewState'
import { useCallback, useEffect, useState } from 'react'
import { Alert, Button, Form, Input, Table } from 'antd'
import { DeleteOutlined, EditOutlined } from '@ant-design/icons'
import { confirmDeleteUnused } from './confirmDelete'
import { deleteParty, listParties, updateParty, type Party } from '../data/chequeRepo'
import Popup from './Popup'
import QuickAddParty from './QuickAddParty'

interface EditValues {
  name?: string
  phone?: string
  address?: string
}

function EditPartyForm({ party, onSaved, onCancel }: { party: Party; onSaved: () => void; onCancel: () => void }) {
  const [form] = Form.useForm<EditValues>()
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function onFinish(v: EditValues) {
    setError(null)
    setSaving(true)
    try {
      await updateParty(party.id, {
        name: (v.name ?? '').trim(),
        phone: v.phone?.trim() || null,
        address: v.address?.trim() || null,
      })
      onSaved()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update party')
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      {error && <Alert type="error" showIcon message={error} className="mb-4" />}
    <Form<EditValues>
      name="editParty"
      form={form}
      layout="vertical"
      initialValues={{ name: party.name, phone: party.phone ?? '', address: party.address ?? '' }}
      onFinish={onFinish}
    >
      <Form.Item
        label="Party name"
        name="name"
        rules={[
          { required: true, whitespace: true, message: 'Party name is required' },
          { min: 2, message: 'Party name must be at least 2 characters' },
        ]}
      >
        <Input />
      </Form.Item>
      <Form.Item label="Phone" name="phone">
        <Input />
      </Form.Item>
      <Form.Item label="Address" name="address">
        <Input />
      </Form.Item>
      <div className="flex gap-2">
        <Button type="primary" htmlType="submit" loading={saving}>
          Save party
        </Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </Form>
    </>
  )
}

export default function PartiesPage() {
  // Off until the owner has applied migration 20261203000016_delete_party.sql; then build with VITE_PARTY_DELETE=on.
  const canDelete = import.meta.env.VITE_PARTY_DELETE === 'on'
  const [parties, setParties] = useState<Party[]>([])
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState<Party | null>(null)

  const reload = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setParties(await listParties())
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load parties')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void reload()
  }, [reload])

  return (
    <div className="mx-auto max-w-3xl p-3 sm:p-6">
      <h2 className="mb-4 font-display text-2xl font-bold">Parties</h2>
      <div className="mb-6">
        <QuickAddParty onCreated={() => void reload()} />
      </div>
      {loading ? <DataViewState kind="loading" title="Loading parties" /> :
        error ? <DataViewState kind="error" title="Couldn’t load parties" detail={error} onRetry={() => void reload()} /> :
        parties.length === 0 ? <DataViewState kind="empty" title="No parties yet" detail="Add one using the form above." /> :
        <Table<Party>
        rowKey="id"
        size="small"
        pagination={false}
        dataSource={parties}
        scroll={{ x: true }}
        columns={[
          { title: 'Name', dataIndex: 'name' },
          { title: 'Phone', dataIndex: 'phone' },
          { title: 'Address', dataIndex: 'address' },
          {
            title: '',
            key: 'edit',
            render: (_: unknown, p) => (
              <div className="flex justify-end gap-1">
                <Button size="small" icon={<EditOutlined />} aria-label={`Edit ${p.name}`} onClick={() => setEditing(p)}>
                  Edit
                </Button>
                {canDelete && (
                  <Button
                    size="small"
                    type="text"
                    danger
                    icon={<DeleteOutlined />}
                    aria-label={`Delete ${p.name}`}
                    onClick={() =>
                      void confirmDeleteUnused({
                        kind: 'party',
                        name: p.name,
                        instead: 'A party with cheques is kept; you can still edit its name, phone and address.',
                        remove: () => deleteParty(p.id),
                        onDone: () => void reload(),
                      })
                    }
                  />
                )}
              </div>
            ),
          },
        ]}
      />}
      <Popup title="Edit party" open={editing !== null} onClose={() => setEditing(null)}>
        {editing && (
          <EditPartyForm
            party={editing}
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

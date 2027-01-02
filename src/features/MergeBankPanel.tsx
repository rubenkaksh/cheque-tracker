import { useEffect, useState } from 'react'
import { Alert, Button, Select } from 'antd'
import { mergeBanks, previewBankMerge, type Bank } from '../data/chequeRepo'

export default function MergeBankPanel({ source, banks, onCancel, onDone }: {
  source: Bank
  banks: Bank[]
  onCancel: () => void
  onDone: () => void
}) {
  const [target, setTarget] = useState<string>()
  const [count, setCount] = useState<number>()
  const [error, setError] = useState<string>()
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    let live = true
    previewBankMerge(source.id).then((n) => { if (live) setCount(n) })
      .catch((e: unknown) => { if (live) setError(e instanceof Error ? e.message : 'Could not count cheques') })
    return () => { live = false }
  }, [source.id])

  async function confirm() {
    if (!target || count === undefined) return
    setSaving(true)
    setError(undefined)
    try {
      await mergeBanks(source.id, target)
      onDone()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not merge banks')
    } finally {
      setSaving(false)
    }
  }

  return <div className="flex flex-col gap-3">
    <p>Choose the bank to keep when merging <strong>{source.name}</strong>.</p>
    <Select aria-label="Bank to keep" placeholder="Choose bank" value={target} onChange={setTarget}
      options={banks.filter((b) => b.id !== source.id && b.active !== false).map((b) => ({ value: b.id, label: b.name }))} />
    {error && <Alert type="error" showIcon message={error} />}
    {count === undefined && !error && <Alert type="info" showIcon message="Counting cheques…" />}
    {count !== undefined && <Alert type="warning" showIcon
      message={`${count} cheque${count === 1 ? '' : 's'} will move`}
      description="Includes deleted cheques. The duplicate bank will be deactivated and each move recorded in history." />}
    <div className="flex justify-end gap-2">
      <Button onClick={onCancel}>Cancel</Button>
      <Button type="primary" disabled={!target || count === undefined} loading={saving} onClick={() => void confirm()}>Confirm merge</Button>
    </div>
  </div>
}

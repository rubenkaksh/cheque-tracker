import { useEffect, useState } from 'react'
import { Alert, Button, Input, Select, message } from 'antd'
import { adminResetStatus, listAgents, unflagHandover, type Agent, type Cheque } from '../data/chequeRepo'
import { ALL_STATUSES, labelFor, type ChequeStatus } from '../data/transitions'
import { STATUS_ICONS } from './statusIcons'
import Popup from './Popup'
import DataViewState from './DataViewState'

export default function ResetChequePanel({ cheque, mode, onClose, onChanged }: {
  cheque: Cheque
  mode: 'reset' | 'handover'
  onClose: () => void
  onChanged: () => void
}) {
  const [status, setStatus] = useState<ChequeStatus | null>(null)
  const [reason, setReason] = useState('')
  const [agentId, setAgentId] = useState<string>()
  const [agents, setAgents] = useState<Agent[] | null>(null)
  const [agentError, setAgentError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  const [confirm, setConfirm] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const handover = mode === 'handover'

  useEffect(() => {
    if (!handover) return
    let live = true
    setAgents(null)
    setAgentError(null)
    listAgents().then((a) => { if (live) setAgents(a.filter((x) => x.active !== false)) })
      .catch((e) => { if (live) setAgentError(e instanceof Error ? e.message : 'Could not load agents') })
    return () => { live = false }
  }, [handover, reload])

  const options = ALL_STATUSES.filter((s) =>
    s !== cheque.status && !['partial_cash', 'closed_full_cash', 'replaced', 'party_flagged'].includes(s)
    && (s !== 'with_agent' || !!cheque.agentId),
  )
  const ready = !!reason.trim() && (handover ? !!agentId : !!status)

  async function save() {
    if (!ready) return
    setSaving(true)
    setError(null)
    try {
      if (handover && agentId) await unflagHandover(cheque.id, cheque.version, agentId, reason.trim())
      else if (status) await adminResetStatus(cheque.id, status, cheque.version, reason.trim())
      message.success(handover ? 'Party unflagged and cheque handed over' : 'Status reset')
      onClose()
      onChanged()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the change')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Popup title={handover ? 'Unflag and hand over' : 'Reset status'} open onClose={onClose}>
      <div className="flex flex-col gap-3">
        <div className="text-sm text-muted">{cheque.party} · {cheque.chequeNoNorm}</div>
        <div className="text-sm">Current status: <strong>{labelFor(cheque.status)}</strong></div>
        {error && <Alert type="error" showIcon message={error} />}
        {confirm ? (
          <>
            <Alert type="info" showIcon message={handover
              ? 'This clears the party flag for all its cheques and hands this cheque to the selected agent.'
              : 'This status change will be recorded in history. Resetting status does not clear the party flag.'} />
            <div className="text-sm">{handover ? agents?.find((a) => a.id === agentId)?.name : status && labelFor(status)} · {reason.trim()}</div>
            <div className="flex gap-2">
              <Button type="primary" loading={saving} onClick={() => void save()}>Confirm</Button>
              <Button disabled={saving} onClick={() => setConfirm(false)}>Back</Button>
            </div>
          </>
        ) : (
          <>
            {handover ? (
              agentError ? <DataViewState kind="error" title="Couldn’t load agents" detail={agentError} onRetry={() => setReload((n) => n + 1)} />
                : agents === null ? <DataViewState kind="loading" title="Loading agents" />
                : agents.length === 0 ? <DataViewState kind="empty" title="No active agents" />
                : <Select aria-label="Agent" placeholder="Choose agent" value={agentId} onChange={setAgentId}
                    options={agents.map((a) => ({ value: a.id, label: a.name }))} />
            ) : (
              <>
                <div className="text-sm font-semibold">New status</div>
                <div role="listbox" aria-label="New status" className="flex flex-col gap-1">
                  {options.map((s) => (
                    <button key={s} type="button" role="option" aria-selected={s === status}
                      onClick={() => setStatus(s)}
                      className={`flex items-center gap-2 rounded border px-3 py-2 text-left text-sm ${s === status ? 'border-green bg-paper' : 'border-line'}`}>
                      {STATUS_ICONS[s]} {labelFor(s)}
                    </button>
                  ))}
                </div>
                {cheque.status === 'party_flagged' && <Alert type="info" showIcon message="A status reset leaves the party flagged. Use Unflag and hand over to clear the flag." />}
              </>
            )}
            <label className="text-sm font-semibold" htmlFor="reset-reason">Reason required</label>
            <Input.TextArea id="reset-reason" value={reason} onChange={(e) => setReason(e.target.value)}
              maxLength={500} rows={3} placeholder="Explain the correction" />
            <Button type="primary" disabled={!ready} onClick={() => setConfirm(true)}>Review and confirm</Button>
          </>
        )}
      </div>
    </Popup>
  )
}

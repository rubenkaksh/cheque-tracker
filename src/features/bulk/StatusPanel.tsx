import { useState } from 'react'
import { Button, Empty, Input } from 'antd'
import { CheckOutlined, DisconnectOutlined } from '@ant-design/icons'
import { addDays, type Cheque, type MoveOpts } from '../../data/chequeRepo'
import type { ChequeStatus } from '../../data/transitions'
import { todayKathmandu } from '../../lib/bsdate'
import BsDateField from '../BsDateField'
import type { MoveSpec } from '../MoveHost'
import { STATUS_ICONS } from '../statusIcons'
import { useStatusLabel } from '../useStatusLabel'
import { commonTargets, countCheques } from './bulkActions'

/** Targets that ask for a note (and, for a bounce, the follow-up date), as in MoveHost. */
const ASKS_DETAILS: ChequeStatus[] = ['bounced', 'bad_debt', 'party_flagged']

export default function StatusPanel({
  cheques,
  specFor,
  onConfirm,
}: {
  cheques: Cheque[]
  specFor: (c: Cheque) => MoveSpec
  onConfirm: (to: ChequeStatus, opts: MoveOpts | undefined, label: string) => void
}) {
  const labelFor = useStatusLabel()
  const today = todayKathmandu()
  const [to, setTo] = useState<ChequeStatus>()
  const [note, setNote] = useState('')
  const [followUp, setFollowUp] = useState<string | null>(() => addDays(today, 7))
  const targets = commonTargets(cheques, specFor)

  if (targets.length === 0)
    return (
      <Empty
        image={<DisconnectOutlined aria-hidden className="text-5xl text-muted" />}
        styles={{ image: { height: 56 } }}
        description="The selected cheques share no possible status. Select cheques in a similar state."
      />
    )

  const details = !!to && ASKS_DETAILS.includes(to)
  function confirm() {
    if (!to) return
    const opts = details ? { note: note.trim() || undefined, nextActionDate: to === 'bounced' && followUp ? followUp : undefined } : undefined
    onConfirm(to, opts, labelFor(to))
  }

  return (
    <div className="flex flex-col gap-3" data-testid="status-panel">
      <div className="grid grid-cols-2 gap-2" role="group" aria-label="New status">
        {targets.map((s) => (
          <Button
            key={s}
            icon={STATUS_ICONS[s]}
            type={to === s ? 'primary' : 'default'}
            aria-pressed={to === s}
            className="!h-auto !justify-start !whitespace-normal !py-2 text-left"
            onClick={() => setTo(s)}
          >
            {labelFor(s)}
          </Button>
        ))}
      </div>
      {to === 'bounced' && (
        <div className="flex flex-col gap-1 text-sm">
          Follow up on
          <BsDateField label="Follow up on" min={today} value={followUp} onChange={setFollowUp} />
        </div>
      )}
      {details && (
        <label className="flex flex-col gap-1 text-sm">
          {to === 'party_flagged' ? 'Reason (optional)' : 'Note (optional)'}
          <Input.TextArea rows={3} maxLength={500} showCount value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
      )}
      {to && (
        <Button type="primary" icon={<CheckOutlined />} onClick={confirm}>
          Move {countCheques(cheques.length)} to {labelFor(to)}
        </Button>
      )}
    </div>
  )
}

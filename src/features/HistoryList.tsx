import { useEffect, useState } from 'react'
import { DeleteOutlined, DollarOutlined, EditOutlined, InboxOutlined, MessageOutlined, RollbackOutlined } from '@ant-design/icons'
import { Empty, Spin, Tag } from 'antd'
import { listEvents, type ChequeEvent } from '../data/chequeRepo'
import { colorFor, type HistoryStatus } from '../data/transitions'
import { formatAdAsBs } from '../lib/bsdate'
import { iconFor } from './statusIcons'
import { ACTION_META } from './menu'
import { useStatusLabel } from './useStatusLabel'

const FIELD_NAMES: Record<string, string> = {
  bank_id: 'bank',
  party_id: 'party',
  cheque_no: 'cheque no',
  amount_paisa: 'amount',
  received_date: 'received date',
  maturity_date: 'maturity date',
  agent_id: 'agent',
  note: 'note',
}

function StatusTag({ s }: { s: HistoryStatus }) {
  const labelFor = useStatusLabel()
  return (
    <Tag color={colorFor(s)} icon={iconFor(s)} className="!m-0">
      {labelFor(s)}
    </Tag>
  )
}

/** What happened, in words the office reads: a move shows both statuses, other events a plain label. */
function Headline({ e }: { e: ChequeEvent }) {
  const labelFor = useStatusLabel()
  switch (e.kind) {
    case 'remark':
      return (
        <span className="font-medium">
          <MessageOutlined aria-hidden className="mr-1.5" />
          Remark
        </span>
      )
    case 'edited':
      return (
        <span className="font-medium">
          <EditOutlined aria-hidden className="mr-1.5" />
          Edited{e.fields && e.fields.length > 0 && <span className="font-normal text-muted"> ({e.fields.map((f) => FIELD_NAMES[f] ?? f).join(', ')})</span>}
        </span>
      )
    case 'deleted':
      return (
        <span className="font-medium text-red-700">
          <DeleteOutlined aria-hidden className="mr-1.5" />
          Deleted
        </span>
      )
    case 'returned':
      return (
        <span className="font-medium">
          <span aria-hidden className="mr-1.5">{ACTION_META.return.icon}</span>
          Returned to office by {e.actor ?? 'System'}
        </span>
      )
    case 'postponed':
      return (
        <span className="font-medium">
          <span aria-hidden className="mr-1.5">{ACTION_META.followup.icon}</span>
          Date moved from {formatAdAsBs(e.dates!.from)} to {formatAdAsBs(e.dates!.to)}
          {e.from !== e.to && e.to && `, back to ${labelFor(e.to)}`}
        </span>
      )
    case 'receipt_reversed':
      return (
        <span className="flex flex-wrap items-center gap-1">
          <span className="font-medium">
            <RollbackOutlined aria-hidden className="mr-1.5" />
            Payment reversed
          </span>
          <StatusTag s={e.to} />
        </span>
      )
    case 'receipt':
      return (
        <span className="flex flex-wrap items-center gap-1">
          <span className="font-medium">
            <DollarOutlined aria-hidden className="mr-1.5" />
            Cash received
          </span>
          <StatusTag s={e.to} />
        </span>
      )
    default:
      return (
        <span className="flex flex-wrap items-center gap-1">
          {e.from ? (
            <>
              <StatusTag s={e.from} />
              <span aria-hidden>→</span>
              <span className="sr-only">to</span>
            </>
          ) : (
            <span className="font-medium">
              <InboxOutlined aria-hidden className="mr-1.5" />
              Received as
            </span>
          )}
          <StatusTag s={e.to} />
        </span>
      )
  }
}

/** Status history of one cheque from cheque_events, newest first (moves, remarks, edits, delete, receipts). */
export default function HistoryList({ chequeId, version }: { chequeId: string; version?: number }) {
  const [items, setItems] = useState<ChequeEvent[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    setItems(null)
    listEvents(chequeId)
      .then((r) => live && setItems(r))
      .catch((e) => {
        if (!live) return
        setError(e instanceof Error ? e.message : 'Could not load history')
        setItems([])
      })
    return () => {
      live = false
    }
    // version: a move or edit elsewhere reloads the cheque, so the history reloads with it
  }, [chequeId, version])

  return (
    <section data-testid="history" aria-label="History">
      <h3 className="mb-2 text-sm font-semibold">History</h3>
      {error && <div role="alert" className="mb-2 text-sm text-red-700">{error}</div>}
      {items === null ? (
        <Spin />
      ) : items.length === 0 && !error ? (
        <Empty description="No history yet" image={Empty.PRESENTED_IMAGE_SIMPLE} />
      ) : (
        <ol className="flex flex-col gap-2" data-testid="history-list">
          {items.map((e) => (
            <li key={e.id} data-kind={e.kind} className="rounded border border-line p-2 text-sm">
              <Headline e={e} />
              {e.note && e.kind !== 'edited' && e.kind !== 'deleted' && <div className="mt-1 whitespace-pre-wrap">{e.note}</div>}
              <div className="mt-1 text-xs text-muted">
                {e.actor ?? 'System'} · {formatAdAsBs(e.at.slice(0, 10))}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}

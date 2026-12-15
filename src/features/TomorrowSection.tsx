import type { ReactNode } from 'react'
import { Empty } from 'antd'
import { CarryOutOutlined, FieldTimeOutlined } from '@ant-design/icons'
import type { Cheque } from '../data/chequeRepo'
import { outstandingOf } from '../lib/balance'
import { formatAdAsBs } from '../lib/bsdate'
import { formatNpr } from '../lib/money'

/** Owner 2026-12-05: tomorrow's cheques sit under Today, on the dashboard and the agents page. */
export default function TomorrowSection({ date, cheques, children }: { date: string; cheques: Cheque[]; children: ReactNode }) {
  const total = cheques.reduce((s, c) => s + c.amountPaisa, 0n)
  const due = cheques.reduce((s, c) => s + outstandingOf(c), 0n)
  return (
    <section data-testid="tomorrow-section" className="mt-6">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-line pb-1">
        <h3 className="m-0 flex items-center gap-2 font-display text-lg font-bold">
          <FieldTimeOutlined aria-hidden />
          <span>Tomorrow</span>
          <span className="font-mono text-xs font-normal text-muted">{formatAdAsBs(date)}</span>
        </h3>
        <span className="text-xs text-muted">
          {cheques.length} cheque{cheques.length === 1 ? '' : 's'} · {due !== total && 'Still due '}
          <span className="font-mono">{formatNpr(Number(due))}</span>
        </span>
      </div>
      {cheques.length === 0 ? (
        <Empty image={<CarryOutOutlined aria-hidden className="text-5xl text-muted" />} styles={{ image: { height: 56 } }} description="Nothing matures tomorrow" />
      ) : (
        children
      )}
    </section>
  )
}

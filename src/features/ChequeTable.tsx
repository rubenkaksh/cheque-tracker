import { Button, Empty, Table, Tag } from 'antd'
import { DeleteOutlined } from '@ant-design/icons'
import type { Cheque } from '../data/chequeRepo'
import { colorFor, isTerminal, labelFor } from '../data/transitions'
import { formatAdAsBs, todayKathmandu } from '../lib/bsdate'
import { formatNpr } from '../lib/money'
import { STATUS_ICONS } from './statusIcons'

/**
 * Plain report of cheques, one row each, sorted by maturity: the month view
 * (dashboard "This month", an agent's month). Cards stay for daily work.
 */
export default function ChequeTable({
  cheques,
  showAgent = true,
  onDelete,
}: {
  cheques: Cheque[]
  showAgent?: boolean
  /** Admin only: when given, each row gets a delete button. */
  onDelete?: (c: Cheque) => void
}) {
  const today = todayKathmandu()
  const rows = [...cheques].sort((a, b) => a.maturityDate.localeCompare(b.maturityDate))
  const total = rows.reduce((s, c) => s + c.amountPaisa, 0n)
  return (
    <Table<Cheque>
      data-testid="cheque-table"
      rowKey="id"
      size="small"
      pagination={false}
      dataSource={rows}
      tableLayout="auto"
      locale={{ emptyText: <Empty description="No cheques this month" /> }}
      columns={[
        {
          title: 'Matures',
          width: 1,
          key: 'maturity',
          render: (_, c) => {
            const late = !isTerminal(c.status) && c.maturityDate < today
            return (
              <span className={`whitespace-nowrap font-mono text-xs ${late ? 'font-semibold text-red-700' : ''}`}>
                {formatAdAsBs(c.maturityDate)}
              </span>
            )
          },
        },
        {
          title: 'Party',
          key: 'party',
          render: (_, c) => (
            <>
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-medium">{c.party}</span>
                {/* phones: amount sits with the party, the Amount column is md+ */}
                <span className="whitespace-nowrap font-mono text-xs md:hidden">{formatNpr(Number(c.amountPaisa))}</span>
              </div>
              {/* phones: bank and number under the party, so the row fits without scrolling */}
              <div className="text-[11px] text-muted md:hidden">
                {c.bank} · <span className="font-mono">{c.chequeNoNorm}</span>
                {showAgent && c.agent ? ` · ${c.agent}` : ''}
              </div>
            </>
          ),
        },
        { title: 'Bank', dataIndex: 'bank', responsive: ['md'] },
        { title: 'Cheque no', dataIndex: 'chequeNoNorm', responsive: ['md'], render: (n: string) => <span className="font-mono">{n}</span> },
        {
          title: 'Amount',
          key: 'amount',
          align: 'right',
          responsive: ['md'],
          render: (_, c) => <span className="whitespace-nowrap font-mono">{formatNpr(Number(c.amountPaisa))}</span>,
        },
        {
          title: 'Status',
          key: 'status',
          render: (_, c) => (
            <Tag color={colorFor(c.status)} icon={STATUS_ICONS[c.status]} className="m-0 whitespace-nowrap" title={labelFor(c.status)}>
              <span className="hidden md:inline">{labelFor(c.status)}</span>
            </Tag>
          ),
        },
        ...(showAgent
          ? [{ title: 'Agent', key: 'agent', responsive: ['md' as const], render: (_: unknown, c: Cheque) => c.agent ?? '–' }]
          : []),
        ...(onDelete
          ? [{
              title: '',
              key: 'delete',
              width: 1,
              render: (_: unknown, c: Cheque) => (
                <Button type="text" danger size="small" aria-label={`Delete ${c.party}`} icon={<DeleteOutlined />} onClick={() => onDelete(c)} />
              ),
            }]
          : []),
      ]}
      summary={() =>
        rows.length ? (
          <Table.Summary.Row>
            <Table.Summary.Cell index={0} colSpan={99}>
              <div className="flex items-center justify-between gap-3">
                <span className="font-semibold">
                  {rows.length} cheque{rows.length === 1 ? '' : 's'}
                </span>
                <span data-testid="cheque-table-total" className="whitespace-nowrap font-mono font-semibold">
                  Total {formatNpr(Number(total))}
                </span>
              </div>
            </Table.Summary.Cell>
          </Table.Summary.Row>
        ) : null
      }
    />
  )
}

import { useRef, useState } from 'react'
import { Button, Empty, Table, Tag } from 'antd'
import { DeleteOutlined } from '@ant-design/icons'
import type { Cheque } from '../data/chequeRepo'
import { colorFor, isTerminal, labelFor } from '../data/transitions'
import { formatAdAsBs, todayKathmandu } from '../lib/bsdate'
import { formatNpr } from '../lib/money'
import { isOverdue } from '../lib/overdue'
import ChequeWidget from './ChequeWidget'
import Popup from './Popup'
import { STATUS_ICONS } from './statusIcons'
import MoveHost, { moveOptions, type MoveSpec } from './MoveHost'

/** Same press time and slop as the cards (ChequeWidget). */
const HOLD_MS = 500
const SLOP = 8

/**
 * Plain report of cheques, one row each, sorted by maturity: the month and all views
 * (dashboard and agents). A tap on a row opens that cheque's card (edit, remarks, cash).
 */
export default function ChequeTable({
  cheques,
  showAgent = true,
  emptyText = 'No cheques this month',
  onDelete,
  moveFor,
  onChanged,
}: {
  cheques: Cheque[]
  showAgent?: boolean
  emptyText?: string
  /** Admin only: when given, each row gets a delete button. */
  onDelete?: (c: Cheque) => void
  /** What this role may do with a cheque: press-and-hold or right-click on a row opens the move menu. */
  moveFor?: (c: Cheque) => MoveSpec
  /** A cheque was moved: reload the list. */
  onChanged?: () => void
}) {
  const [moving, setMoving] = useState<{ c: Cheque; origin: { x: number; y: number } | null; drag: boolean } | null>(null)
  const hold = useRef<{ timer?: number; x: number; y: number }>({ x: 0, y: 0 })
  /** Id of the row whose card is open. Looked up in `cheques`, so a deleted or filtered-out one closes. */
  const [openId, setOpenId] = useState<string | null>(null)
  const opened = cheques.find((c) => c.id === openId)
  /** The press that opened the move menu ends in a click: that one must not open the card too. */
  const held = useRef(false)
  /** The row the keyboard opened the menu from: focus returns to it on close. */
  const returnFocus = useRef<HTMLElement | null>(null)
  const canMove = (c: Cheque) => !!moveFor && moveOptions(moveFor(c)).length > 0
  const cancelHold = () => window.clearTimeout(hold.current.timer)
  const today = todayKathmandu()
  const rows = [...cheques].sort((a, b) => a.maturityDate.localeCompare(b.maturityDate))
  const total = rows.reduce((s, c) => s + c.amountPaisa, 0n)
  return (
    <>
    <Table<Cheque>
      data-testid="cheque-table"
      onRow={(c) => ({
        tabIndex: canMove(c) ? 0 : undefined,
        className: moveFor ? 'cursor-pointer' : undefined,
        onClick: (e) => {
          // not the delete button, and not clicks bubbling out of a dialog rendered from this row
          const el = e.target as HTMLElement
          if (!moveFor || held.current || el.closest('button') || !e.currentTarget.contains(el)) return
          setOpenId(c.id)
        },
        'aria-haspopup': canMove(c) ? 'menu' : undefined,
        onPointerDown: (e) => {
          cancelHold()
          held.current = false
          if (!canMove(c) || e.button !== 0 || e.pointerType === 'mouse') return
          // touch / pen: press and hold; moving more than SLOP is a scroll, not a press
          hold.current = { x: e.clientX, y: e.clientY }
          const at = { x: e.clientX, y: e.clientY }
          hold.current.timer = window.setTimeout(() => {
            held.current = true
            setMoving({ c, origin: at, drag: false })
          }, HOLD_MS)
        },
        onPointerMove: (e) => {
          if (Math.hypot(e.clientX - hold.current.x, e.clientY - hold.current.y) >= SLOP) cancelHold()
        },
        onPointerUp: cancelHold,
        onPointerCancel: cancelHold,
        onKeyDown: (e) => {
          // Enter, Space or Shift+F10 on the focused row (not on a button inside it) opens the menu
          if (!canMove(c) || e.target !== e.currentTarget) return
          if (e.key === 'Enter' || e.key === ' ' || (e.key === 'F10' && e.shiftKey)) {
            e.preventDefault()
            returnFocus.current = e.currentTarget as HTMLElement
            setMoving({ c, origin: null, drag: false })
          }
        },
        onContextMenu: (e) => {
          if (!canMove(c)) return
          e.preventDefault()
          cancelHold()
          setMoving({ c, origin: e.clientX === 0 && e.clientY === 0 ? null : { x: e.clientX, y: e.clientY }, drag: false })
        },
      })}
      rowKey="id"
      size="small"
      pagination={false}
      dataSource={rows}
      tableLayout="auto"
      locale={{ emptyText: <Empty description={emptyText} /> }}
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
    {moveFor && (
      <Popup
        title="Cheque"
        open={!!opened}
        onClose={() => {
          // Escape reaches the popup too: while the card's move menu is open it closes only the menu
          if (!document.querySelector('[data-testid="status-wheel"]')) setOpenId(null)
        }}
      >
        {opened && (
          <ChequeWidget
            key={opened.id}
            cheque={opened}
            overdue={isOverdue(opened, today)}
            allowedTo={moveFor(opened).allowedTo}
            pathTo={moveFor(opened).pathTo}
            onChanged={() => onChanged?.()}
          />
        )}
      </Popup>
    )}
    {moving && moveFor && (
      <MoveHost
        cheque={moving.c}
        spec={moveFor(moving.c)}
        origin={moving.origin}
        drag={moving.drag}
        token={
          <div className="w-44 rounded-md border border-line bg-[#fbf8ee] px-2 py-1.5 shadow-card">
            <div className="truncate text-xs font-medium">{moving.c.party}</div>
            <div className="font-mono text-sm font-bold">{formatNpr(Number(moving.c.amountPaisa))}</div>
          </div>
        }
        onFinished={(changed) => {
          setMoving(null)
          returnFocus.current?.focus()
          returnFocus.current = null
          if (changed) onChanged?.()
        }}
      />
    )}
    </>
  )
}

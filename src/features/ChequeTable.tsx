import { useRef, useState, type HTMLAttributes, type ReactNode } from 'react'
import { Button, Checkbox, Empty, Grid, Table, Tag } from 'antd'
import { CalendarOutlined, DeleteOutlined, ScheduleOutlined, WarningOutlined } from '@ant-design/icons'
import type { ColumnType } from 'antd/es/table'
import type { Cheque } from '../data/chequeRepo'
import { colorFor } from '../data/transitions'
import { isPartPaid, outstandingOf } from '../lib/balance'
import { useAuth } from '../lib/auth'
import { menuEntries } from './menu'
import { useStatusLabel } from './useStatusLabel'
import { formatAdAsBs, todayKathmandu } from '../lib/bsdate'
import { formatNpr } from '../lib/money'
import { isOverdue } from '../lib/overdue'
import ChequeWidget from './ChequeWidget'
import Popup from './Popup'
import { STATUS_ICONS } from './statusIcons'
import MoveHost, { type MoveSpec } from './MoveHost'

/** Same press time and slop as the cards (ChequeWidget). */
const HOLD_MS = 500
const SLOP = 8

/** A date heading, or one cheque with its running number. */
type Row = { key: string; date: string; count: number; totalPaisa: bigint; duePaisa: bigint; late: boolean } | { key: string; sn: number; c: Cheque }
const isDate = (r: Row): r is Extract<Row, { date: string }> => 'date' in r

/** Cheques under one heading per maturity date, numbered in that order. */
function groupByMaturity(sorted: Cheque[], today: string, collections?: Map<string, bigint>): Row[] {
  const out: Row[] = []
  let head: Extract<Row, { date: string }> | undefined
  sorted.forEach((c, i) => {
    const date = collections ? today : c.maturityDate
    if (head?.date !== date) {
      head = { key: `date-${date}`, date, count: 0, totalPaisa: 0n, duePaisa: 0n, late: false }
      out.push(head)
    }
    head.count += 1
    head.totalPaisa += collections ? collections.get(c.id) ?? 0n : c.amountPaisa
    head.duePaisa += collections ? collections.get(c.id) ?? 0n : outstandingOf(c)
    head.late ||= !collections && isOverdue(c, today)
    out.push({ key: c.id, sn: i + 1, c })
  })
  return out
}

/**
 * Plain report of cheques grouped by maturity date (owner 2026-12-03), dashboard and agents.
 * A tap on a row opens that cheque's card (edit, remarks, cash).
 */
export default function ChequeTable({
  cheques,
  showAgent = true,
  emptyText = 'No cheques this month',
  onDelete,
  moveFor: moveSpecFor,
  onChanged,
  selection,
  collectedAmounts,
}: {
  cheques: Cheque[]
  collectedAmounts?: Map<string, bigint>
  showAgent?: boolean
  emptyText?: string
  /** Admin only: when given, each row gets a delete button. */
  onDelete?: (c: Cheque) => void
  /** What this role may do with a cheque: press-and-hold or right-click on a row opens the move menu. */
  moveFor?: (c: Cheque) => MoveSpec
  /** A cheque was moved: reload the list. */
  onChanged?: () => void
  /** Select mode: rows are ticked by a tap; the card popup, move menu and delete column are off. */
  selection?: { has(id: string): boolean; toggle(id: string): void }
}) {
  const moveFor = selection ? undefined : moveSpecFor
  const remove = selection ? undefined : onDelete
  const [moving, setMoving] = useState<{ c: Cheque; origin: { x: number; y: number } | null; drag: boolean } | null>(null)
  const hold = useRef<{ timer?: number; x: number; y: number }>({ x: 0, y: 0 })
  /** Id of the row whose card is open. Looked up in `cheques`, so a deleted or filtered-out one closes. */
  const [openId, setOpenId] = useState<string | null>(null)
  const opened = cheques.find((c) => c.id === openId)
  /** The press that opened the move menu ends in a click: that one must not open the card too. */
  const held = useRef(false)
  /** The row the keyboard opened the menu from: focus returns to it on close. */
  const returnFocus = useRef<HTMLElement | null>(null)
  const { role } = useAuth()
  const labelFor = useStatusLabel()
  const canMove = (c: Cheque) => !!moveFor && menuEntries(c, role, moveFor(c)).length > 0
  const cancelHold = () => window.clearTimeout(hold.current.timer)
  const today = todayKathmandu()
  const sorted = [...cheques].sort((a, b) => a.maturityDate.localeCompare(b.maturityDate))
  const total = sorted.reduce((s, c) => s + (collectedAmounts ? collectedAmounts.get(c.id) ?? 0n : c.amountPaisa), 0n)
  const wide = !!Grid.useBreakpoint().md
  const money = (p: bigint) => <span className="whitespace-nowrap font-mono">{formatNpr(Number(p))}</span>
  const due = collectedAmounts ? total : sorted.reduce((s, c) => s + outstandingOf(c), 0n)
  const remaining = (c: Cheque) =>
    isPartPaid(c) && <div className="whitespace-nowrap font-mono text-xs font-bold">Remaining {formatNpr(Number(outstandingOf(c)))}</div>
  const statusTag = (c: Cheque) => (
    <Tag color={colorFor(c.status)} icon={STATUS_ICONS[c.status]} className="m-0 whitespace-nowrap" title={labelFor(c.status)}>
      <span className="hidden md:inline">{labelFor(c.status)}</span>
    </Tag>
  )

  const column = (title: string, key: string, cell: (c: Cheque, sn: number) => ReactNode, extra: ColumnType<Row> = {}): ColumnType<Row> => ({
    title,
    key,
    ...extra,
    onCell: (r) => (isDate(r) ? { colSpan: 0 } : {}),
    render: (_, r) => (isDate(r) ? null : cell(r.c, r.sn)),
  })
  const columns: ColumnType<Row>[] = [
    ...(selection
      ? // the row takes the tap, so the box itself does not (it would toggle twice)
        [column('', 'select', (c) => <Checkbox className="pointer-events-none" aria-label={`Select ${c.party} ${c.chequeNoNorm}`} checked={selection.has(c.id)} />, { width: 1 })]
      : []),
    column('Sn', 'sn', (c, sn) => <span className={`font-mono text-xs ${isOverdue(c, today) ? 'font-semibold text-red-700' : 'text-muted'}`}>{sn}</span>, { width: 1 }),
    column('Party name', 'party', (c) =>
      wide ? (
        <span className="font-medium">{c.party}</span>
      ) : (
        // phones: two lines per cheque, so eight fields fit without sideways scrolling
        <>
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-medium">{c.party}</span>
            <div className="text-right text-xs">
              {money(collectedAmounts ? collectedAmounts.get(c.id) ?? 0n : c.amountPaisa)}
              {!collectedAmounts && remaining(c)}
            </div>
          </div>
          <div className="text-[11px] text-muted">
            {c.bank} · <span className="whitespace-nowrap">rec <span className="font-mono">{formatAdAsBs(c.receivedDate)}</span></span>
            {showAgent ? ` · ${c.agent ?? 'no agent'}` : ''}
          </div>
        </>
      ),
    ),
    ...(wide
      ? [
          column('Bank', 'bank', (c) => c.bank),
          column(
            collectedAmounts ? 'Collected today' : 'Amount',
            'amount',
            (c) => (
              <>
                {money(collectedAmounts ? collectedAmounts.get(c.id) ?? 0n : c.amountPaisa)}
                {!collectedAmounts && remaining(c)}
              </>
            ),
            { align: 'right' },
          ),
          column('Received date', 'received', (c) => <span className="whitespace-nowrap font-mono text-xs">{formatAdAsBs(c.receivedDate)}</span>),
          ...(showAgent ? [column('Agent', 'agent', (c) => c.agent ?? '–')] : []),
        ]
      : []),
    column('Status', 'status', statusTag, { width: 1 }),
    ...(remove
      ? [column('', 'delete', (c) => <Button type="text" danger size="small" aria-label={`Delete ${c.party}`} icon={<DeleteOutlined />} onClick={() => remove(c)} />, { width: 1 })]
      : []),
  ]
  // the first cell of a date heading spans the whole row
  const first = columns[0]
  columns[0] = {
    ...first,
    onCell: (r) => (isDate(r) ? { colSpan: columns.length } : {}),
    render: (v, r, i) => (isDate(r) ? <DateHeading row={r} today={today} collection={!!collectedAmounts} /> : (first.render?.(v, r, i) as ReactNode)),
  }
  const selectProps = (c: Cheque, pick: NonNullable<typeof selection>): HTMLAttributes<HTMLElement> => ({
    tabIndex: 0,
    className: `cursor-pointer ${pick.has(c.id) ? 'ant-table-row-selected' : ''}`,
    'aria-selected': pick.has(c.id),
    onClick: () => pick.toggle(c.id),
    onKeyDown: (e) => {
      if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return
      e.preventDefault()
      pick.toggle(c.id)
    },
  })
  const rowProps = (c: Cheque): HTMLAttributes<HTMLElement> => ({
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
  })
  return (
    <>
    <Table<Row>
      data-testid="cheque-table"
      onRow={(r) => (isDate(r) ? ({ 'data-testid': 'date-row' } as HTMLAttributes<HTMLElement>) : selection ? selectProps(r.c, selection) : rowProps(r.c))}
      rowKey="key"
      size="small"
      pagination={false}
      dataSource={groupByMaturity(sorted, today, collectedAmounts)}
      tableLayout="auto"
      locale={{ emptyText: <Empty description={emptyText} /> }}
      columns={columns}
      summary={() =>
        sorted.length ? (
          <Table.Summary.Row>
            <Table.Summary.Cell index={0} colSpan={columns.length}>
              <div className="flex items-center justify-between gap-3">
                <span className="font-semibold">
                  {sorted.length} cheque{sorted.length === 1 ? '' : 's'}
                </span>
                <span data-testid="cheque-table-total" className="flex flex-wrap justify-end gap-x-3 font-mono font-semibold">
                  {due === total ? (
                    <span className="whitespace-nowrap">{collectedAmounts ? 'Collected' : 'Total'} {formatNpr(Number(total))}</span>
                  ) : (
                    <>
                      <span className="whitespace-nowrap">Cheques {formatNpr(Number(total))}</span>
                      <span className="whitespace-nowrap">Still due {formatNpr(Number(due))}</span>
                    </>
                  )}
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

/** One heading per maturity date: overdue, today or upcoming, each with its own icon. */
function DateHeading({ row, today, collection }: { row: Extract<Row, { date: string }>; today: string; collection?: boolean }) {
  const [icon, word, tone] = collection
    ? [<ScheduleOutlined key="i" aria-hidden />, 'Collected today', 'text-ink']
    : row.late
    ? [<WarningOutlined key="i" aria-hidden />, 'Overdue', 'text-red-700']
    : row.date === today
      ? [<ScheduleOutlined key="i" aria-hidden />, 'Matures today', 'text-ink']
      : [<CalendarOutlined key="i" aria-hidden />, row.date < today ? 'Matured' : 'Matures', 'text-muted']
  return (
    <div className={`flex items-center justify-between gap-3 text-xs font-semibold ${tone}`}>
      <span className="inline-flex items-center gap-1.5">
        {icon}
        <span>
          {word} <span className="whitespace-nowrap font-mono">{formatAdAsBs(row.date)}</span> · {row.count}
          <span className="hidden sm:inline"> cheque{row.count === 1 ? '' : 's'}</span>
        </span>
      </span>
      <span className="text-right font-mono">
        <span className="block whitespace-nowrap">{formatNpr(Number(row.totalPaisa))}</span>
        {row.duePaisa !== row.totalPaisa && <span className="block whitespace-nowrap">Still due {formatNpr(Number(row.duePaisa))}</span>}
      </span>
    </div>
  )
}

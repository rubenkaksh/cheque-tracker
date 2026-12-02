import { useMemo, useState } from 'react'
import { Alert } from 'antd'
import { LeftOutlined, RightOutlined } from '@ant-design/icons'
import dayjs from 'dayjs'
import { BS_MAX_YEAR, BS_MIN_YEAR, BS_MONTH_NAMES, adToBs, bsMonthDays, bsToAd, formatBsAd, todayKathmandu } from '../lib/bsdate'

export interface BsCalendarProps {
  /** AD ISO date currently selected, if any. */
  value?: string | null
  /** A day was tapped: AD ISO date. */
  onPick: (adIso: string) => void
  /** Inclusive AD ISO bounds; days outside are disabled. */
  min?: string
  max?: string
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function viewOf(ad: string | null | undefined): { year: number; month: number } | null {
  if (!ad) return null
  try {
    const b = adToBs(ad)
    return { year: b.year, month: b.month }
  } catch {
    return null
  }
}

/** Month grid of the Bikram Sambat calendar, Sunday first. Built on the table in lib/bsdate (BS 2000-2090). */
export default function BsCalendar({ value, onPick, min, max }: BsCalendarProps) {
  const today = todayKathmandu()
  const outOfRange = !!value && viewOf(value) === null
  const [view, setView] = useState(() => viewOf(value) ?? viewOf(today) ?? { year: BS_MIN_YEAR, month: 1 })

  const { cells, count } = useMemo(() => {
    const count = bsMonthDays(view.year, view.month) ?? 0
    const lead = count ? dayjs(bsToAd(view.year, view.month, 1)).day() : 0
    return { cells: [...Array(lead).fill(null), ...Array.from({ length: count }, (_, i) => i + 1)] as (number | null)[], count }
  }, [view])

  const atStart = view.year === BS_MIN_YEAR && view.month === 1
  const atEnd = view.year === BS_MAX_YEAR && view.month === 12
  const shift = (d: 1 | -1) =>
    setView((v) => {
      const m = v.month + d
      return m < 1 ? { year: v.year - 1, month: 12 } : m > 12 ? { year: v.year + 1, month: 1 } : { year: v.year, month: m }
    })

  const selected = value && !outOfRange ? value : null

  return (
    <div data-testid="bs-calendar" role="group" aria-label="BS calendar">
      {outOfRange && (
        <Alert type="error" showIcon className="mb-2" message={`This date is outside the supported BS range (${BS_MIN_YEAR}-${BS_MAX_YEAR}).`} />
      )}
      <div className="mb-1 flex items-center justify-between">
        <button type="button" aria-label="Previous month" disabled={atStart} onClick={() => shift(-1)} className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-paper disabled:opacity-30">
          <LeftOutlined />
        </button>
        <div className="font-display text-sm font-extrabold uppercase tracking-[0.1em]" aria-live="polite" data-testid="bs-month-title">
          {BS_MONTH_NAMES[view.month - 1]} {view.year}
        </div>
        <button type="button" aria-label="Next month" disabled={atEnd} onClick={() => shift(1)} className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-paper disabled:opacity-30">
          <RightOutlined />
        </button>
      </div>
      <div className="grid grid-cols-7 text-center text-[11px] font-semibold text-muted">
        {WEEKDAYS.map((w) => (
          <div key={w} className="py-1">
            {w}
          </div>
        ))}
      </div>
      <div className="grid min-h-[264px] grid-cols-7 content-start" role="grid">
        {cells.map((d, i) => {
          if (d === null) return <div key={`b${i}`} className="h-11" />
          const ad = bsToAd(view.year, view.month, d)
          const disabled = (min !== undefined && ad < min) || (max !== undefined && ad > max)
          const isSel = ad === selected
          const isToday = ad === today
          return (
            <button
              key={d}
              type="button"
              role="gridcell"
              disabled={disabled}
              aria-selected={isSel}
              aria-label={`${BS_MONTH_NAMES[view.month - 1]} ${d}, ${view.year}`}
              data-today={isToday || undefined}
              onClick={() => onPick(ad)}
              className={`mx-auto my-0.5 flex h-10 w-10 items-center justify-center rounded-full text-sm tabular-nums ${
                isSel ? 'bg-green font-bold text-white' : 'hover:bg-paper'
              } ${isToday && !isSel ? 'ring-2 ring-green-2' : ''} disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent`}
            >
              {d}
            </button>
          )
        })}
      </div>
      {count === 0 && <Alert type="error" showIcon message="This month is outside the supported BS range." />}
      <div className="mt-1 text-center text-xs text-muted" data-testid="bs-ad-footer">
        {selected ? formatBsAd(selected) : 'Tap a day'}
      </div>
    </div>
  )
}

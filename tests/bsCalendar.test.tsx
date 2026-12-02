import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import dayjs from 'dayjs'
import { describe, expect, it, vi } from 'vitest'
import BsCalendar from '../src/features/BsCalendar'
import { BS_MONTH_NAMES, adToBs, bsMonthDays, bsToAd, todayKathmandu } from '../src/lib/bsdate'

describe('BsCalendar (T363)', () => {
  it('renders a BS month with the right first weekday and day count', () => {
    const ad = bsToAd(2082, 8, 15)
    render(<BsCalendar value={ad} onPick={() => {}} />)
    expect(screen.getByTestId('bs-month-title')).toHaveTextContent(`${BS_MONTH_NAMES[7]} 2082`)
    const days = within(screen.getByRole('grid')).getAllByRole('gridcell')
    expect(days).toHaveLength(bsMonthDays(2082, 8)!)
    // blank cells before day 1 = weekday of day 1 (Sunday = 0)
    const grid = screen.getByRole('grid')
    const firstIdx = Array.from(grid.children).indexOf(days[0])
    expect(firstIdx).toBe(dayjs(bsToAd(2082, 8, 1)).day())
    expect(days.find((d) => d.getAttribute('aria-selected') === 'true')).toHaveTextContent('15')
  })

  it('picking a day calls onPick with the AD ISO date', async () => {
    const onPick = vi.fn()
    render(<BsCalendar value={bsToAd(2082, 8, 15)} onPick={onPick} />)
    await userEvent.click(screen.getByRole('gridcell', { name: `${BS_MONTH_NAMES[7]} 20, 2082` }))
    expect(onPick).toHaveBeenCalledWith(bsToAd(2082, 8, 20))
  })

  it('arrows move months, across the year edge', async () => {
    render(<BsCalendar value={bsToAd(2082, 1, 5)} onPick={() => {}} />)
    await userEvent.click(screen.getByRole('button', { name: 'Previous month' }))
    expect(screen.getByTestId('bs-month-title')).toHaveTextContent(`${BS_MONTH_NAMES[11]} 2081`)
  })

  it('disables days after max (received date cannot be in the future)', () => {
    const today = todayKathmandu()
    render(<BsCalendar value={today} max={today} onPick={() => {}} />)
    const t = adToBs(today)
    const cells = screen.getAllByRole('gridcell')
    const enabled = cells.filter((c) => !(c as HTMLButtonElement).disabled)
    expect(enabled).toHaveLength(t.day)
    expect(cells.find((c) => c.getAttribute('data-today'))).toHaveTextContent(String(t.day))
  })

  it('a date outside BS 2000-2090 shows an inline error, no crash', () => {
    render(<BsCalendar value="1800-01-01" onPick={() => {}} />)
    expect(screen.getByText(/outside the supported BS range/i)).toBeInTheDocument()
    expect(screen.getByTestId('bs-calendar')).toBeInTheDocument()
  })
})

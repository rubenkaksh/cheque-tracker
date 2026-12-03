import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ChequeTable from '../src/features/ChequeTable'
import Dashboard from '../src/features/Dashboard'
import HistoryList from '../src/features/HistoryList'
import { moveOptions } from '../src/features/MoveHost'
import { listEvents, setRepo, type ChequeRepo } from '../src/data/chequeRepo'
import {
  ALL_STATUSES,
  ALLOWED_ROWS,
  isMatured,
  isTerminal,
  labelFor,
  multiHopPaths,
  transitionsFor,
  type ChequeStatus,
} from '../src/data/transitions'
import { AuthContext } from '../src/lib/auth'
import { makeFakeRepo } from './fakeRepo'

const REMOVED = ['stale', 'pdc_hold', 'cleared']

function as(role: 'admin' | 'agent', ui: ReactElement) {
  return render(
    <AuthContext.Provider value={{ session: null, role, loading: false, signOut: async () => {} }}>{ui}</AuthContext.Provider>,
  )
}

describe('status rework: transitions (migration 0015)', () => {
  it('the three removed statuses are gone from the model', () => {
    for (const s of REMOVED) expect(ALL_STATUSES).not.toContain(s)
    for (const r of ALLOWED_ROWS) {
      expect(REMOVED).not.toContain(r.from)
      expect(REMOVED).not.toContain(r.to)
    }
    expect(ALL_STATUSES).toHaveLength(12)
  })

  it('closed_full_cash replaces cleared on deposited, enquiry and redeposit; deposited gains partial_cash', () => {
    const t = transitionsFor('admin')
    expect(t.deposited).toEqual(expect.arrayContaining(['closed_full_cash', 'partial_cash', 'bounced', 'enquiry']))
    expect(t.enquiry).toContain('closed_full_cash')
    expect(t.redeposit).toContain('closed_full_cash')
    expect(t.in_office).toEqual(['with_agent', 'deposited'])
  })

  it('agent rows: with_agent->deposited, deposited->closed/partial/bounced, bounced->partial/closed, partial->closed', () => {
    const t = transitionsFor('agent')
    expect(t.with_agent).toEqual(['deposited'])
    expect([...t.deposited].sort()).toEqual(['bounced', 'closed_full_cash', 'partial_cash'])
    expect([...t.bounced].sort()).toEqual(['closed_full_cash', 'partial_cash'])
    expect(t.partial_cash).toEqual(['closed_full_cash'])
    expect(t.in_office).toEqual([])
  })

  it('isMatured: with_agent, in_office and paid_at_office only', () => {
    expect(isMatured('in_office', '2026-12-01', '2026-12-02')).toBe(true)
    expect(isMatured('deposited', '2026-12-01', '2026-12-02')).toBe(false)
  })

  it('labels: closed_full_cash reads as paid in full; removed statuses still have an old-history label', () => {
    expect(labelFor('closed_full_cash')).toBe('Closed (paid in full)')
    expect(labelFor('cleared')).toMatch(/old/)
    expect(labelFor('stale')).toMatch(/old/)
    expect(labelFor('pdc_hold')).toMatch(/old/)
  })
})

describe('multiHopPaths', () => {
  it('admin from In office: Full cash and Bounced via Deposited, never ending in partial_cash / replaced / with_agent', () => {
    const p = multiHopPaths('admin', 'in_office')
    expect(p.closed_full_cash).toEqual(['in_office', 'deposited', 'closed_full_cash'])
    expect(p.bounced).toEqual(['in_office', 'deposited', 'bounced'])
    expect(p.enquiry).toEqual(['in_office', 'deposited', 'enquiry'])
    expect(p.deposited).toBeUndefined() // direct, not multi-hop
    for (const s of ['partial_cash', 'replaced', 'with_agent'] as ChequeStatus[]) expect(p[s]).toBeUndefined()
  })

  it('agent from With agent: Full cash and Bounced via Deposited', () => {
    const p = multiHopPaths('agent', 'with_agent')
    expect(p.closed_full_cash).toEqual(['with_agent', 'deposited', 'closed_full_cash'])
    expect(p.bounced).toEqual(['with_agent', 'deposited', 'bounced'])
  })

  it('full cash is a plain move only from deposited / enquiry / redeposit: from Bounced the path goes through Redeposit', () => {
    expect(multiHopPaths('admin', 'bounced').closed_full_cash).toEqual(['bounced', 'redeposit', 'closed_full_cash'])
    expect(multiHopPaths('agent', 'bounced').closed_full_cash).toBeUndefined() // agents have no redeposit
    expect(multiHopPaths('admin', 'bounced').party_flagged).toEqual(['bounced', 'bad_debt', 'party_flagged'])
  })

  it('terminal statuses have no paths', () => {
    expect(multiHopPaths('admin', 'closed_full_cash')).toEqual({})
    expect(multiHopPaths('admin', 'party_flagged')).toEqual({})
  })
})

describe('moveOptions (the long-press menu entries)', () => {
  it('lists direct targets first, then multi-hop ones with the statuses they pass through', () => {
    const o = moveOptions({
      allowedTo: transitionsFor('admin').in_office,
      pathTo: multiHopPaths('admin', 'in_office'),
    })
    expect(o.map((x) => x.status).slice(0, 2)).toEqual(['with_agent', 'deposited'])
    const full = o.find((x) => x.status === 'closed_full_cash')
    expect(full?.via).toEqual(['deposited'])
    expect(o.find((x) => x.status === 'deposited')?.via).toBeUndefined()
  })

  it('never offers replaced (it needs a new cheque number)', () => {
    const o = moveOptions({ allowedTo: transitionsFor('admin').bounced, pathTo: multiHopPaths('admin', 'bounced') })
    expect(o.map((x) => x.status)).not.toContain('replaced')
  })

  it('is empty when the role has nothing to move to', () => {
    expect(moveOptions({ allowedTo: transitionsFor('agent').in_office, pathTo: multiHopPaths('agent', 'in_office') })).toEqual([])
  })
})

describe('fake repo: moveChequePath', () => {
  let repo: ChequeRepo
  beforeEach(() => {
    repo = makeFakeRepo()
    setRepo(repo)
  })

  it('walks In office -> Deposited -> Bounced, one logged event per hop, newest first', async () => {
    const [c] = (await repo.listCheques()).filter((x) => x.party === 'Test Traders Pvt')
    expect(c.status).toBe('in_office')
    await repo.moveChequePath(c.id, 'bounced', c.version, { note: 'returned: funds' })
    const after = (await repo.listCheques()).find((x) => x.id === c.id)!
    expect(after.status).toBe('bounced')
    expect(after.version).toBe(c.version + 2)
    const ev = await repo.listEvents(c.id)
    expect(ev.map((e) => [e.from, e.to])).toEqual([
      ['deposited', 'bounced'],
      ['in_office', 'deposited'],
    ])
    expect(ev[0].note).toBe('returned: funds')
  })

  it('refuses a stale version and an unreachable target, leaving the cheque alone', async () => {
    const [c] = (await repo.listCheques()).filter((x) => x.party === 'Test Traders Pvt')
    await expect(repo.moveChequePath(c.id, 'bounced', c.version + 5)).rejects.toThrow(/changed by someone else/)
    await expect(repo.moveChequePath(c.id, 'partial_cash', c.version)).rejects.toThrow(/no allowed path/)
    expect((await repo.listCheques()).find((x) => x.id === c.id)!.status).toBe('in_office')
  })
})

describe('long-press / right-click move menu on a cheque card', () => {
  let repo: ChequeRepo
  const setup = async (role: 'admin' | 'agent', party: string) => {
    repo = makeFakeRepo(role)
    setRepo(repo)
    as(role, <Dashboard />)
    await screen.findByTestId('today')
    await userEvent.click(await screen.findByText('All'))
    await userEvent.type(screen.getByPlaceholderText('Party or cheque no'), party)
    await waitFor(() => expect(screen.getAllByTestId('cheque-widget')).toHaveLength(1))
    return screen.getByTestId('cheque-widget')
  }
  const labels = () => screen.getAllByRole('menuitem').map((i) => i.getAttribute('aria-label'))

  afterEach(() => vi.useRealTimers())

  it('admin, In office: right-click offers direct and multi-hop targets, with "via" hints', async () => {
    const card = await setup('admin', 'Test Traders')
    fireEvent.contextMenu(within(card).getByTestId('card-face'), { clientX: 50, clientY: 50 })
    await screen.findByRole('menu')
    expect(labels()).toEqual(
      expect.arrayContaining([
        'With agent',
        'Deposited',
        'Closed (paid in full), via Deposited',
        'Bounced, via Deposited',
        'Enquiry, via Deposited',
      ]),
    )
    expect(labels()).not.toContain('Replaced')
  })

  it('agent, With agent: only what the agent role allows (Deposited, then Full cash / Bounced via Deposited)', async () => {
    const card = await setup('agent', 'Test Mart')
    fireEvent.contextMenu(within(card).getByTestId('card-face'), { clientX: 50, clientY: 50 })
    await screen.findByRole('menu')
    expect(labels()).toEqual(['Deposited', 'Closed (paid in full), via Deposited', 'Bounced, via Deposited'])
  })

  it('a cheque with no allowed move gets no menu', async () => {
    const card = await setup('agent', 'Test Traders') // In office: agents have no rows from it
    fireEvent.contextMenu(within(card).getByTestId('card-face'), { clientX: 50, clientY: 50 })
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(within(card).queryByRole('button', { name: 'Move status' })).not.toBeInTheDocument()
  })

  it('picking a multi-hop target runs the whole path: In office -> Full cash is two logged moves', async () => {
    const card = await setup('admin', 'Test Traders')
    fireEvent.contextMenu(within(card).getByTestId('card-face'), { clientX: 50, clientY: 50 })
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Closed (paid in full), via Deposited' }))
    // a final status asks for one confirm tap
    await userEvent.click(within(await screen.findByTestId('wheel-confirm')).getByRole('button', { name: 'Move' }))
    const c = (await repo.listCheques()).find((x) => x.party === 'Test Traders Pvt')!
    await waitFor(async () => expect((await repo.listEvents(c.id)).length).toBe(2))
    expect((await repo.listEvents(c.id)).map((e) => [e.from, e.to])).toEqual([
      ['deposited', 'closed_full_cash'],
      ['in_office', 'deposited'],
    ])
  })

  it('Bounced asks for a note and follow-up date first, then moves through Deposited', async () => {
    const card = await setup('admin', 'Test Traders')
    fireEvent.contextMenu(within(card).getByTestId('card-face'), { clientX: 50, clientY: 50 })
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Bounced, via Deposited' }))
    const form = await screen.findByTestId('move-details')
    await userEvent.type(within(form).getByRole('textbox', { name: /note/i }), 'insufficient funds')
    await userEvent.click(within(form).getByRole('button', { name: 'Move to Bounced' }))
    await waitFor(() => expect(within(screen.getByTestId('cheque-widget')).getAllByText('Bounced').length).toBeGreaterThan(0))
    const c = (await repo.listCheques()).find((x) => x.party === 'Test Traders Pvt')!
    expect((await repo.listEvents(c.id))[0]).toMatchObject({ from: 'deposited', to: 'bounced', note: 'insufficient funds' })
  })

  it('press and hold for 500 ms opens the menu; a tap, or a drag past the slop, does not', async () => {
    const card = await setup('admin', 'Test Traders')
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const face = within(card).getByTestId('card-face')
    // tap: down and up straight away
    fireEvent.pointerDown(face, { pointerId: 1, button: 0, clientX: 40, clientY: 40 })
    fireEvent.pointerUp(face, { pointerId: 1, clientX: 40, clientY: 40 })
    act(() => void vi.advanceTimersByTime(700))
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    // scroll: finger moves 30px before the timer fires
    fireEvent.pointerDown(face, { pointerId: 2, button: 0, clientX: 40, clientY: 40 })
    fireEvent.pointerMove(face, { pointerId: 2, clientX: 40, clientY: 70 })
    act(() => void vi.advanceTimersByTime(700))
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    fireEvent.pointerUp(face, { pointerId: 2, clientX: 40, clientY: 70 })
    // hold
    fireEvent.pointerDown(face, { pointerId: 3, button: 0, clientX: 40, clientY: 40 })
    act(() => void vi.advanceTimersByTime(400))
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    act(() => void vi.advanceTimersByTime(150))
    expect(screen.getByRole('menu')).toBeInTheDocument()
  })

  it('Escape closes the menu without moving anything; the card face is focusable for the keyboard menu key', async () => {
    const card = await setup('admin', 'Test Traders')
    const face = within(card).getByTestId('card-face')
    expect(face).toHaveAttribute('tabindex', '0')
    expect(face).toHaveAttribute('aria-haspopup', 'menu')
    fireEvent.contextMenu(face, { clientX: 0, clientY: 0 }) // keyboard-triggered menu has no pointer position
    await screen.findByRole('menu')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
    expect(within(card).getByText('In office')).toBeInTheDocument()
  })
})

describe('History list', () => {
  it('shows moves newest first with status labels, edit / remark / delete events labelled, and legacy statuses', async () => {
    const repo = makeFakeRepo()
    vi.spyOn(repo, 'listEvents').mockResolvedValue([
      { id: 'e5', at: '2026-12-02T05:00:00Z', kind: 'deleted', from: 'deposited', to: 'deposited', note: 'deleted', actor: 'Asha' },
      { id: 'e4', at: '2026-12-01T05:00:00Z', kind: 'remark', from: 'bounced', to: 'bounced', note: 'Promised cash Friday', actor: 'Asha' },
      { id: 'e3', at: '2026-11-30T05:00:00Z', kind: 'edited', from: 'bounced', to: 'bounced', note: 'edited', actor: 'Office', fields: ['amount_paisa', 'maturity_date'] },
      { id: 'e2', at: '2026-11-29T05:00:00Z', kind: 'move', from: 'deposited', to: 'bounced', note: 'funds', actor: 'Asha' },
      { id: 'e1', at: '2026-11-20T05:00:00Z', kind: 'move', from: 'stale', to: 'in_office', note: 'status rework 2026-12-02' },
      { id: 'e0', at: '2026-11-01T05:00:00Z', kind: 'move', from: null, to: 'in_office', note: '', actor: 'Asha' },
    ])
    setRepo(repo)
    render(<HistoryList chequeId="x" />)
    const list = await screen.findByTestId('history-list')
    const rows = within(list).getAllByRole('listitem')
    expect(rows.map((r) => r.getAttribute('data-kind'))).toEqual(['deleted', 'remark', 'edited', 'move', 'move', 'move'])
    expect(within(rows[0]).getByText('Deleted')).toBeInTheDocument()
    expect(within(rows[1]).getByText('Remark')).toBeInTheDocument()
    expect(within(rows[1]).getByText('Promised cash Friday')).toBeInTheDocument()
    expect(within(rows[2]).getByText(/Edited/)).toHaveTextContent('amount, maturity date')
    expect(within(rows[3]).getByText('Deposited')).toBeInTheDocument()
    expect(within(rows[3]).getByText('Bounced')).toBeInTheDocument()
    expect(within(rows[3]).getByText('funds')).toBeInTheDocument()
    // a removed status still reads, flagged as old, with an icon
    expect(within(rows[4]).getByText('Stale (old)')).toBeInTheDocument()
    expect(rows[4].querySelector('.anticon')).not.toBeNull()
    expect(rows[4]).toHaveTextContent('System') // migration events have no actor
    expect(within(rows[5]).getByText('Received as')).toBeInTheDocument()
  })

  it('shows an empty state and an error state', async () => {
    const repo = makeFakeRepo()
    setRepo(repo)
    vi.spyOn(repo, 'listEvents').mockResolvedValueOnce([])
    const r = render(<HistoryList chequeId="x" />)
    expect(await screen.findByText('No history yet')).toBeInTheDocument()
    r.unmount()
    vi.spyOn(repo, 'listEvents').mockRejectedValueOnce(new Error('boom'))
    render(<HistoryList chequeId="x" />)
    expect(await within(await screen.findByTestId('history')).findByRole('alert')).toHaveTextContent('boom')
  })

  it('records what a real move logged (fake repo round trip)', async () => {
    const repo = makeFakeRepo()
    setRepo(repo)
    const c = (await repo.listCheques()).find((x) => x.party === 'Test Traders Pvt')!
    await repo.transitionCheque(c.id, 'deposited', c.version, { note: 'to Himalaya bank' })
    expect((await listEvents(c.id))[0]).toMatchObject({ from: 'in_office', to: 'deposited', note: 'to Himalaya bank' })
    render(<HistoryList chequeId={c.id} />)
    expect(await screen.findByText('to Himalaya bank')).toBeInTheDocument()
  })
})

describe('keyboard access to the move menu', () => {
  const keys = [
    ['Enter', '{Enter}'],
    ['Space', ' '],
    ['Shift+F10', '{Shift>}{F10}{/Shift}'],
  ] as const

  describe.each(keys)('card face, %s', (_name, seq) => {
    it('opens the menu from the focused face, and focus returns to the face on close', async () => {
      const repo = makeFakeRepo('admin')
      setRepo(repo)
      as('admin', <Dashboard />)
      await screen.findByTestId('today')
      await userEvent.click(await screen.findByText('All'))
      await userEvent.type(screen.getByPlaceholderText('Party or cheque no'), 'Test Traders')
      await waitFor(() => expect(screen.getAllByTestId('cheque-widget')).toHaveLength(1))
      const face = within(screen.getByTestId('cheque-widget')).getByTestId('card-face')
      act(() => face.focus())
      await userEvent.keyboard(seq)
      await screen.findByRole('menu')
      await userEvent.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
      expect(face).toHaveFocus()
    })
  })

  describe.each(keys)('month-view row, %s', (_name, seq) => {
    it('opens the menu from the focused row, and focus returns to the row on close', async () => {
      const repo = makeFakeRepo('admin')
      setRepo(repo)
      const all = await repo.listCheques()
      const cheque = all.find((c) => c.status === 'in_office')!
      const t = transitionsFor('admin')
      as(
        'admin',
        <ChequeTable cheques={[cheque]} moveFor={(c) => ({ allowedTo: t[c.status as ChequeStatus] })} />,
      )
      const row = (await screen.findByTestId('cheque-table')).querySelector('tbody tr[data-row-key]') as HTMLElement
      expect(row).toHaveAttribute('tabindex', '0')
      act(() => row.focus())
      await userEvent.keyboard(seq)
      await screen.findByRole('menu')
      await userEvent.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
      expect(row).toHaveFocus()
    })
  })

  it('a key on a control inside the row does not open the menu; a row with no moves is not focusable', async () => {
    const repo = makeFakeRepo('admin')
    setRepo(repo)
    const all = await repo.listCheques()
    const closed = all.find((c) => c.status === 'closed_full_cash')
    const cheque = all.find((c) => c.status === 'in_office')!
    as(
      'admin',
      <ChequeTable
        cheques={closed ? [cheque, closed] : [cheque]}
        onDelete={() => {}}
        moveFor={(c) => ({ allowedTo: transitionsFor('admin')[c.status as ChequeStatus] })}
      />,
    )
    const rows = (await screen.findByTestId('cheque-table')).querySelectorAll('tbody tr[data-row-key]')
    const del = within(rows[0] as HTMLElement).getAllByRole('button')[0]
    act(() => del.focus())
    await userEvent.keyboard('{Shift>}{F10}{/Shift}')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    if (closed) expect(Array.from(rows).some((r) => r.getAttribute('tabindex') === null)).toBe(true)
  })
})

describe('terminal statuses', () => {
  it('paid, replaced and flagged cheques are terminal, so they never read overdue or BOUNCED', () => {
    for (const s of ['closed_full_cash', 'replaced', 'party_flagged'] as ChequeStatus[]) expect(isTerminal(s)).toBe(true)
  })
  it('bad_debt is NOT terminal: it still has moves (party_flagged, closed_full_cash)', () => {
    expect(isTerminal('bad_debt')).toBe(false)
    expect(transitionsFor('admin').bad_debt).toEqual(['party_flagged', 'closed_full_cash'])
  })
})

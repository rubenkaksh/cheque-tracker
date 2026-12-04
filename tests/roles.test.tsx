import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Dashboard from '../src/features/Dashboard'
import { setRepo, type ChequeRepo } from '../src/data/chequeRepo'
import { AuthContext } from '../src/lib/auth'
import { todayKathmandu } from '../src/lib/bsdate'
import { makeFakeRepo } from './fakeRepo'
import { openCard } from './openCard'

const h = vi.hoisted(() => ({ role: 'agent' as 'admin' | 'agent' }))

vi.mock('../src/lib/supabase', () => ({
  getSupabase: () => ({
    auth: {
      getSession: async () => ({ data: { session: { user: { id: 'u1', email: 'x@test.invalid' } } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signOut: async () => {},
    },
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { role: h.role } }) }) }),
    }),
  }),
}))

import App from '../src/App'

function as(role: 'admin' | 'agent', ui: ReactElement) {
  return render(
    <AuthContext.Provider
      value={{
        session: { user: { id: 'u1', email: `${role}@test.invalid` } } as never,
        role,
        loading: false,
        signOut: async () => {},
      }}
    >
      {ui}
    </AuthContext.Provider>,
  )
}

async function cardFor(text: string) {
  await screen.findByTestId('today')
  await userEvent.click(await screen.findByText('All'))
  await userEvent.clear(screen.getByPlaceholderText('Party or cheque no'))
  await userEvent.type(screen.getByPlaceholderText('Party or cheque no'), text)
  return openCard(text)
}

/** The move menu: long press on a phone, right-click here. */
const openMoves = (card: HTMLElement) => fireEvent.contextMenu(within(card).getByTestId('card-face'), { clientX: 50, clientY: 50 })

describe('role-aware dashboard actions', () => {
  let repo: ChequeRepo
  beforeEach(() => {
    repo = makeFakeRepo()
    setRepo(repo)
  })

  it('agent on own matured with_agent cheque can only deposit (withdraw at bank/SACCOS)', async () => {
    as('agent', <Dashboard />)
    const card = await cardFor('Test Mart')
    // to the agent holding it, the cheque is simply new (owner drawing 2026-12-04)
    expect(within(card).getByText('New')).toBeInTheDocument()
    expect(within(card).getByTestId('matured-tag')).toBeInTheDocument()
    openMoves(card)
    const items = await screen.findAllByRole('menuitem')
    // the agent's only direct move is Deposited; the rest are reached through it
    expect(items.map((i) => i.getAttribute('aria-label'))).toEqual([
      'Deposited',
      'Closed (paid in full), via Deposited',
      'Bounced, via Deposited',
    ])
  })

  it('agent gets Partial cash, Closed and New follow up on a bounced cheque while the 0018 moves are off', async () => {
    as('agent', <Dashboard />)
    const card = await cardFor('Test Hardware')
    openMoves(card)
    const items = await screen.findAllByRole('menuitem')
    expect(items.map((i) => i.getAttribute('aria-label'))).toEqual(['Partial cash', 'Closed (paid in full)', 'New follow up'])
  })

  it('admin has a move menu and no Hold button (pdc_hold is gone)', async () => {
    as('admin', <Dashboard />)
    const card = await cardFor('Test Traders')
    expect(within(card).queryByRole('button', { name: 'Hold' })).not.toBeInTheDocument()
    openMoves(card)
    expect(await screen.findAllByRole('menuitem')).not.toHaveLength(0)
  })

  it('Partial cash from the move menu opens Record cash, shows the balance and calls recordReceipt on the repo', async () => {
    const spy = vi.spyOn(repo, 'recordReceipt')
    as('agent', <Dashboard />)
    const card = await cardFor('Test Hardware')
    openMoves(card)
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Partial cash' }))
    const dialog = (await screen.findByTestId('receipt-balance')).closest('[role="dialog"]') as HTMLElement
    await waitFor(() => expect(within(dialog).getByTestId('receipt-balance')).toHaveTextContent('NPR 22,000'))
    await userEvent.type(within(dialog).getByLabelText('Amount (NPR)'), '5000')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record' }))
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1))
    expect(spy.mock.calls[0][0]).toMatchObject({
      chequeId: 'fake-5',
      amountPaisa: 500000n,
      method: 'cash',
      receivedOn: todayKathmandu(),
    })
    await waitFor(() => expect(within(screen.getByTestId('cheque-widget')).getByText('Partial cash')).toBeInTheDocument())
    // a part-paid cheque takes the next part payment too, with the amount typed
    openMoves(screen.getByTestId('cheque-widget'))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Partial cash' }))
    const next = (await screen.findAllByTestId('receipt-balance')).at(-1)!.closest('[role="dialog"]') as HTMLElement
    await waitFor(() => expect(within(next).getByTestId('receipt-balance')).toHaveTextContent('NPR 17,000'))
    await userEvent.type(within(next).getByLabelText('Amount (NPR)'), '2000')
    await userEvent.click(within(next).getByRole('button', { name: 'Record' }))
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(2))
    expect(spy.mock.calls[1][0]).toMatchObject({ chequeId: 'fake-5', amountPaisa: 200000n })
  })

  it('agent sees only the Dashboard tab', async () => {
    h.role = 'agent'
    render(<App />)
    await screen.findByTestId('user-menu')
    expect(screen.getByRole('menuitem', { name: 'Dashboard' })).toBeInTheDocument()
    for (const n of ['Banks', 'Parties', 'New cheque']) {
      expect(screen.queryByRole('menuitem', { name: n })).not.toBeInTheDocument()
    }
  })
})


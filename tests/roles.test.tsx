import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Dashboard from '../src/features/Dashboard'
import { setRepo, type ChequeRepo } from '../src/data/chequeRepo'
import { AuthContext } from '../src/lib/auth'
import { todayKathmandu } from '../src/lib/bsdate'
import { makeFakeRepo } from './fakeRepo'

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
  await waitFor(() => expect(screen.getAllByTestId('cheque-widget')).toHaveLength(1))
  return screen.getByTestId('cheque-widget')
}

describe('role-aware dashboard actions', () => {
  let repo: ChequeRepo
  beforeEach(() => {
    repo = makeFakeRepo()
    setRepo(repo)
  })

  it('agent on own matured with_agent cheque can only deposit (withdraw at bank/SACCOS)', async () => {
    as('agent', <Dashboard />)
    const card = await cardFor('Test Mart')
    expect(within(card).getByText('With agent')).toBeInTheDocument()
    expect(within(card).getByTestId('matured-tag')).toBeInTheDocument()
    await userEvent.click(within(card).getByRole('button', { name: 'Move status' }))
    const items = await screen.findAllByRole('menuitem')
    // the agent's only direct move is Deposited; the rest are reached through it
    expect(items.map((i) => i.getAttribute('aria-label'))).toEqual([
      'Deposited',
      'Closed (paid in full), via Deposited',
      'Bounced, via Deposited',
    ])
  })

  it('agent sees Record cash and a Move status menu of only Partial cash / Closed on a bounced cheque', async () => {
    as('agent', <Dashboard />)
    const card = await cardFor('Test Hardware')
    expect(within(card).getByRole('button', { name: 'Record cash' })).toBeInTheDocument()
    await userEvent.click(within(card).getByRole('button', { name: 'Move status' }))
    const items = await screen.findAllByRole('menuitem')
    expect(items.map((i) => i.getAttribute('aria-label'))).toEqual(['Partial cash', 'Closed (paid in full)'])
  })

  it('admin has Move status and no Hold button (pdc_hold is gone)', async () => {
    as('admin', <Dashboard />)
    const card = await cardFor('Test Traders')
    expect(within(card).queryByRole('button', { name: 'Hold' })).not.toBeInTheDocument()
    expect(within(card).getByRole('button', { name: 'Move status' })).toBeInTheDocument()
  })

  it('Record cash opens, shows the balance and calls recordReceipt on the repo', async () => {
    const spy = vi.spyOn(repo, 'recordReceipt')
    as('agent', <Dashboard />)
    const card = await cardFor('Test Hardware')
    await userEvent.click(within(card).getByRole('button', { name: 'Record cash' }))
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


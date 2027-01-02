import { todayKathmandu } from '../src/lib/bsdate'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import AgentsPage from '../src/features/AgentsPage'
import Dashboard from '../src/features/Dashboard'
import { BankSheet } from '../src/features/cheque/FieldSheet'
import { setRepo, type Bank, type ChequeRepo } from '../src/data/chequeRepo'
import { AuthContext } from '../src/lib/auth'
import { makeFakeRepo } from './fakeRepo'

// Owner 2026-12-01: month view as a plain table; agents as chips; bank picked by keyboard; "Party" not "Pay".

const asAdmin = (ui: ReactElement) =>
  render(
    <AuthContext.Provider value={{ session: null, role: 'admin', loading: false, signOut: async () => {} }}>
      {ui}
    </AuthContext.Provider>,
  )

describe('month view and agent chips', () => {
  let repo: ChequeRepo
  beforeEach(async () => {
    repo = makeFakeRepo()
    await repo.createAgent({ email: 'a@test.invalid', password: 'longenough-pw', fullName: 'Test Agent A' })
    await repo.createAgent({ email: 'b@test.invalid', password: 'longenough-pw', fullName: 'Test Agent B' })
    const list = repo.listCheques.bind(repo)
    repo.listCheques = async () => (await list()).map((c) => c.agentId ? { ...c, receivedDate: todayKathmandu() } : c)
    setRepo(repo)
  })

  it('dashboard has no Critical today / This week; This month shows a table with a total', async () => {
    asAdmin(<Dashboard />)
    await screen.findAllByTestId('cheque-widget')
    expect(screen.queryByText('Critical today')).toBeNull()
    expect(screen.queryByText('This week')).toBeNull()
    await userEvent.click(screen.getByText(/^This month/))
    const table = await screen.findByTestId('cheque-table')
    expect(screen.queryByTestId('cheque-widget')).toBeNull()
    // seeded maturities today, -1, -3 at least fall in this BS month only if the month started 3+ days ago;
    // assert against the data, not a fixed count
    const rows = within(table).getAllByRole('row').filter((r) => r.getAttribute('data-row-key'))
    expect(rows.length).toBeGreaterThan(0)
    expect(screen.getByTestId('cheque-table-total')).toHaveTextContent(/\d/)
    expect(within(table).getByText('Test Traders Pvt')).toBeInTheDocument() // matures today
  })

  it('agent chip shows collections today and all dates', async () => {
    asAdmin(<AgentsPage />)
    await userEvent.click(await screen.findByText('All', { selector: '.ant-segmented-item-label span' }))
    await userEvent.click(await screen.findByRole('tab', { name: /Test Agent B/ }))
    const held = await screen.findByTestId('all-agent-2')
    expect(within(held).getAllByRole('row').filter((row) => row.hasAttribute('data-row-key')).length).toBeGreaterThan(0)
    expect(within(held).getByText('Test Agro')).toBeInTheDocument()
    expect(screen.queryByText('This month')).toBeNull()
    expect(within(held).queryByText('Test Mart')).toBeNull()
  })

  it('an agent holding cheques cannot be removed', async () => {
    asAdmin(<AgentsPage />)
    await userEvent.click(await screen.findByText('All', { selector: '.ant-segmented-item-label span' }))
    await userEvent.click(await screen.findByRole('tab', { name: /Test Agent A/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Remove Test Agent A' }))
    expect(await screen.findByText(/still holds 1 cheque/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove' })).toBeDisabled()
  })
})

describe('bank picker keyboard', () => {
  const banks: Bank[] = [
    { id: 'b1', name: 'Test Bank Himalaya', kind: 'bank', active: true, color: '#174d3c' },
    { id: 'b2', name: 'Test Bank Everest', kind: 'bank', active: true, color: '#1f5f8b' },
    { id: 'b3', name: 'Test Saccos Kavre', kind: 'saccos', active: true, color: '#8b5a1f' },
  ]
  it('type to filter, arrows to move, Enter to pick', async () => {
    const onPick = vi.fn()
    render(<BankSheet open onClose={() => {}} banks={banks} canAdd={false} onPick={onPick} onBankAdded={() => {}} />)
    const input = await screen.findByLabelText('Find bank')
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onPick).toHaveBeenLastCalledWith('b2')
    fireEvent.change(input, { target: { value: 'kav' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onPick).toHaveBeenLastCalledWith('b3')
  })
})

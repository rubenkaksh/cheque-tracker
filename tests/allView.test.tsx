import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import AgentsPage from '../src/features/AgentsPage'
import Dashboard from '../src/features/Dashboard'
import { setRepo, type ChequeRepo } from '../src/data/chequeRepo'
import { AuthContext } from '../src/lib/auth'
import { inBouncedList } from '../src/lib/overdue'
import { makeFakeRepo } from './fakeRepo'

const asAdmin = (ui: React.ReactElement) =>
  render(
    <AuthContext.Provider value={{ session: null, role: 'admin', loading: false, signOut: async () => {} }}>{ui}</AuthContext.Provider>,
  )

describe('All view and the Bounced list (owner 2026-12-03)', () => {
  let repo: ChequeRepo
  beforeEach(() => {
    repo = makeFakeRepo()
    setRepo(repo)
  })

  it('All is the same table as This month, over every cheque, with count and total', async () => {
    const n = (await repo.listCheques()).length
    asAdmin(<Dashboard />)
    await screen.findAllByTestId('cheque-widget')
    await userEvent.click(screen.getByText('All'))
    const table = await screen.findByTestId('cheque-table')
    expect(table).toHaveTextContent(`${n} cheques`)
    expect(within(table).getByTestId('cheque-table-total')).toBeInTheDocument()
    expect(screen.queryByTestId('cheque-widget')).toBeNull()
  })

  it('overdue counts as in the Bounced list unless it is at the bank or finished', async () => {
    const [c] = await repo.listCheques()
    const late = (status: typeof c.status) => inBouncedList({ ...c, status, maturityDate: '2026-01-01' }, '2026-12-03')
    expect(['in_office', 'with_agent', 'bounced', 'partial_cash'].map((s) => late(s as typeof c.status))).toEqual([true, true, true, true])
    expect(['deposited', 'redeposit', 'closed_full_cash'].map((s) => late(s as typeof c.status))).toEqual([false, false, false])
  })

  it('Agents page has an All view next to Today and This month', async () => {
    await repo.createAgent({ email: 'a@test.invalid', password: 'longenough-pw', fullName: 'Test Agent A' })
    asAdmin(<AgentsPage />)
    await userEvent.click(await screen.findByText('All', { selector: '.ant-segmented-item-label *, .ant-segmented-item-label' }))
    expect(await screen.findByTestId('all-all')).toHaveTextContent("All agents' cheques, every date")
  })
})

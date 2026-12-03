import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import Dashboard from '../src/features/Dashboard'
import { setRepo, type ChequeRepo } from '../src/data/chequeRepo'
import { ALLOWED_ROWS, isMatured } from '../src/data/transitions'
import { AuthContext } from '../src/lib/auth'
import { makeFakeRepo } from './fakeRepo'
import { openCard } from './openCard'

function as(role: 'admin' | 'agent', ui: ReactElement) {
  return render(
    <AuthContext.Provider value={{ session: null, role, loading: false, signOut: async () => {} }}>
      {ui}
    </AuthContext.Provider>,
  )
}

async function cardFor(party: string) {
  await screen.findAllByTestId('cheque-widget')
  await userEvent.click(screen.getByText('All'))
  return openCard(party)
}

describe('flow-diagram UI (migration 0010)', () => {
  let repo: ChequeRepo
  beforeEach(() => {
    repo = makeFakeRepo()
    setRepo(repo)
  })

  it('ALLOWED_ROWS mirrors the 31 DB rows (migration 0015), 7 of them for agents', () => {
    expect(ALLOWED_ROWS).toHaveLength(31)
    expect(ALLOWED_ROWS.filter((r) => r.role === 'agent')).toHaveLength(7)
  })

  it('isMatured: only pre-deposit statuses on or after the maturity date', () => {
    const t = '2026-11-27'
    expect(isMatured('paid_at_office', t, t)).toBe(true)
    expect(isMatured('with_agent', '2026-11-20', t)).toBe(true)
    expect(isMatured('in_office', '2026-12-01', t)).toBe(false)
    expect(isMatured('deposited', '2026-11-20', t)).toBe(false)
  })

  it('shows the Matured tag on a matured cheque and not on a future one', async () => {
    const r = as('admin', <Dashboard />)
    expect(within(await cardFor('Test Traders Pvt')).getByTestId('matured-tag')).toBeInTheDocument()
    r.unmount()
    as('admin', <Dashboard />)
    expect(within(await cardFor('Test Stores')).queryByTestId('matured-tag')).not.toBeInTheDocument()
  })

  it('admin adds a remark with a follow-up date; it is listed and shown on the card', async () => {
    as('admin', <Dashboard />)
    const card = await cardFor('Test Hardware')
    await userEvent.click(within(card).getByRole('button', { name: 'Remarks' }))
    const panel = await screen.findByTestId('remarks-panel')
    await userEvent.type(within(panel).getByLabelText('Remark'), 'Party promised cash on Friday')
    await userEvent.click(within(panel).getByLabelText('Set next follow-up date'))
    await userEvent.click(within(panel).getByRole('button', { name: 'Add remark' }))
    await waitFor(() =>
      expect(within(screen.getByTestId('remarks-list')).getByText('Party promised cash on Friday')).toBeInTheDocument(),
    )
    await waitFor(() => expect(within(card).getByTestId('follow-up')).toBeInTheDocument())
  })

  it('bounced cheque with no agent reads as on hold; admin can hand it to an agent, agent cannot', async () => {
    const r = as('admin', <Dashboard />)
    const card = await cardFor('Test Hardware')
    expect(within(card).getByTestId('custody')).toHaveTextContent('On hold at office (no agent)')
    expect(within(card).getByRole('button', { name: 'Hand to agent' })).toBeInTheDocument()
    r.unmount()
    as('agent', <Dashboard />)
    const agentCard = await cardFor('Test Hardware')
    expect(within(agentCard).queryByRole('button', { name: 'Hand to agent' })).not.toBeInTheDocument()
    expect(within(agentCard).getByRole('button', { name: 'Remarks' })).toBeInTheDocument()
  })

  it('Bounced tab lists bounced and overdue cheques; overdue ones keep their status (owner 2026-12-03)', async () => {
    as('admin', <Dashboard />)
    await screen.findAllByTestId('cheque-widget')
    expect(screen.queryByText(/Follow-ups due/)).toBeNull()
    await userEvent.click(screen.getAllByText('Bounced').find((e) => e.closest('.ant-segmented'))!)
    const cards = screen.getAllByTestId('cheque-widget')
    const card = (party: string) => cards.find((c) => within(c).queryByText(party))
    expect(within(card('Test Hardware')!).getByText('BOUNCED')).toBeInTheDocument()
    // late and still with the agent: listed, status untouched
    expect(within(card('Test Mart')!).getByText('With agent')).toBeInTheDocument()
    expect(within(card('Test Mart')!).queryByText('BOUNCED')).toBeNull()
    // late but at the bank: not listed
    expect(card('Test Enterprises')).toBeUndefined()
  })
})

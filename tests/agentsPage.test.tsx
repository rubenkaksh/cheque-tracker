import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import AgentsPage, { isWithAgent } from '../src/features/AgentsPage'
import type { Cheque } from '../src/data/chequeRepo'
import { addDays, setRepo } from '../src/data/chequeRepo'
import { todayKathmandu } from '../src/lib/bsdate'
import { AuthContext } from '../src/lib/auth'
import { makeFakeRepo } from './fakeRepo'

const asAdmin = (ui: React.ReactElement) =>
  render(
    <AuthContext.Provider value={{ session: null, role: 'admin', loading: false, signOut: async () => {} }}>
      {ui}
    </AuthContext.Provider>,
  )

describe('AgentsPage: cheques per agent', () => {
  beforeEach(async () => {
    const repo = makeFakeRepo()
    // ids agent-1 / agent-2 match the seeded with_agent cheques (Test Mart, Test Agro)
    await repo.createAgent({ email: 'a@test.invalid', password: 'longenough-pw', fullName: 'Test Agent A' })
    await repo.createAgent({ email: 'b@test.invalid', password: 'longenough-pw', fullName: 'Test Agent B' })
    await repo.createAgent({ email: 'c@test.invalid', password: 'longenough-pw', fullName: 'Test Agent C' })
    setRepo(repo)
  })

  it('shows the total and lists each agent’s cheques', async () => {
    asAdmin(<AgentsPage />)
    await userEvent.click(await screen.findByText('Needs action'))
    // All agents chip is first and selected: every held cheque, and the month table with an Agent column
    const all = await screen.findByTestId('today-all')
    expect(within(all).getByText('Test Mart')).toBeInTheDocument()
    expect(within(all).getByText('Test Agro')).toBeInTheDocument()
    await userEvent.click(screen.getByText('This month'))
    const allMonth = screen.getByTestId('month-all')
    expect(within(allMonth).getByText('Test Agro')).toBeInTheDocument()
    expect(allMonth).toHaveTextContent('Test Agent B')
    expect(within(allMonth).queryByText('Test Traders Pvt')).toBeNull()
    await userEvent.click(screen.getByText('Needs action'))
    await userEvent.click(screen.getByRole('tab', { name: /Test Agent A/ }))
    const a = await screen.findByTestId('today-agent-1')
    expect(within(a).getByText('Test Mart')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('tab', { name: /Test Agent B/ }))
    expect(within(await screen.findByTestId('today-agent-2')).getByText('Test Agro')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('tab', { name: /Test Agent C/ }))
    expect(screen.queryByTestId('today-agent-3')).toBeNull()
    expect(screen.getByText('Nothing needs action today for Test Agent C')).toBeInTheDocument()
    const summary = screen.getByTestId('with-agents-summary')
    expect(summary).toHaveTextContent(/Need action today\s*2/)
    expect(summary).toHaveTextContent(/Held by agents\s*2/)
  })
})

describe('AgentsPage: Today counts only what needs action', () => {
  it('a held cheque maturing later is not in Today or the chip count', async () => {
    const repo = makeFakeRepo()
    for (const n of ['A', 'B', 'C']) await repo.createAgent({ email: `${n}@test.invalid`, password: 'longenough-pw', fullName: `Test Agent ${n}` })
    await repo.addCheque({
      bankId: 'b1', party: 'Test Later', chequeNo: '900001', amountPaisa: 500000n,
      receivedDate: addDays(todayKathmandu(), -1), maturityDate: addDays(todayKathmandu(), 5),
      status: 'with_agent', agentId: 'agent-3',
    } as never)
    setRepo(repo)
    asAdmin(<AgentsPage />)
    await userEvent.click(await screen.findByText('Needs action'))
    const chip = await screen.findByTestId('agent-chip-agent-3')
    expect(within(chip).getByLabelText('0 need action today')).toBeInTheDocument()
    await userEvent.click(chip)
    expect(screen.getByTestId('agent-panel-agent-3')).toHaveTextContent('0 need action today · holds 1')
    expect(screen.getByText('Nothing needs action today for Test Agent C')).toBeInTheDocument()
    expect(screen.getByTestId('with-agents-summary')).toHaveTextContent(/Held by agents\s*3/)
  })
})

describe('isWithAgent', () => {
  const row = (status: string, agentId: string | null) => ({ status, agentId }) as unknown as Cheque
  it('counts only cheques an agent physically holds', () => {
    expect(isWithAgent(row('with_agent', 'agent-1'))).toBe(true)
    expect(isWithAgent(row('bounced', 'agent-1'))).toBe(true)
    expect(isWithAgent(row('partial_cash', 'agent-1'))).toBe(true)
    // stale agent_id after the cheque came back or went to the bank
    expect(isWithAgent(row('in_office', 'agent-1'))).toBe(false)
    expect(isWithAgent(row('deposited', 'agent-1'))).toBe(false)
    expect(isWithAgent(row('pdc_hold', 'agent-1'))).toBe(false)
    expect(isWithAgent(row('bounced', null))).toBe(false)
  })
})

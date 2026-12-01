import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import AgentsPage from '../src/features/AgentsPage'
import AssignAgentPanel from '../src/features/AssignAgentPanel'
import Dashboard from '../src/features/Dashboard'
import { custodyOf } from '../src/features/custody'
import { setRepo, type Cheque, type ChequeRepo } from '../src/data/chequeRepo'
import { AuthContext } from '../src/lib/auth'
import { makeFakeRepo } from './fakeRepo'

// Owner 2026-12-01: "which cheque held by which agent i am not able to see".
// Hosted had a with_agent cheque with agent_id null: transition_cheque moves to with_agent without an agent.

const asAdmin = (ui: ReactElement) =>
  render(
    <AuthContext.Provider value={{ session: null, role: 'admin', loading: false, signOut: async () => {} }}>
      {ui}
    </AuthContext.Provider>,
  )

const row = (status: string, agentId?: string, agent?: string) => ({ status, agentId, agent }) as unknown as Cheque

describe('custodyOf: who holds the cheque, on the card', () => {
  it('names the holding agent and flags a with_agent cheque with nobody named', () => {
    expect(custodyOf(row('with_agent', 'a1', 'Ram'))).toEqual({ text: 'With Ram', tone: 'held' })
    expect(custodyOf(row('with_agent'))?.tone).toBe('missing')
    expect(custodyOf(row('bounced', 'a1', 'Ram'))?.text).toBe('With Ram for recovery')
    expect(custodyOf(row('bounced'))?.text).toBe('On hold at office (no agent)')
    // stale agent_id after the cheque came back: not held, only who brought it
    expect(custodyOf(row('in_office', 'a1', 'Ram'))?.text).toBe('Brought by Ram')
    expect(custodyOf(row('in_office'))).toBeNull()
  })
})

describe('agent holding in the UI', () => {
  let repo: ChequeRepo
  beforeEach(async () => {
    repo = makeFakeRepo()
    await repo.createAgent({ email: 'a@test.invalid', password: 'longenough-pw', fullName: 'Test Agent A' })
    setRepo(repo)
  })

  it('dashboard card shows the agent holding a with_agent cheque', async () => {
    asAdmin(<Dashboard />)
    await screen.findAllByTestId('cheque-widget')
    await userEvent.click(screen.getByText('All'))
    const card = screen.getAllByTestId('cheque-widget').find((c) => within(c).queryByText('Test Mart'))!
    expect(within(card).getByTestId('custody')).toHaveTextContent('With Test Agent A')
  })

  it('moving to with_agent with no agent assigned is refused', async () => {
    const c = (await repo.listCheques()).find((x) => x.party === 'Test Traders Pvt')!
    await expect(repo.transitionCheque(c.id, 'with_agent', c.version)).rejects.toThrow(/assign an agent/)
  })

  it('Agents page lists with_agent cheques that have no agent', async () => {
    // legacy rows written before the guard (migration 0012): with_agent, no agent
    setRepo({
      ...repo,
      listCheques: async () =>
        (await repo.listCheques()).map((x) =>
          x.party === 'Test Traders Pvt' ? { ...x, status: 'with_agent', agentId: undefined } : x,
        ),
    })
    asAdmin(<AgentsPage />)
    const alert = await screen.findByTestId('unassigned-with-agent')
    expect(alert).toHaveTextContent('1 cheque marked')
    expect(within(alert).getByText('Test Traders Pvt')).toBeInTheDocument()
  })

  it('handing an office cheque to an agent sets the agent and the status', async () => {
    const c = (await repo.listCheques()).find((x) => x.party === 'Test Traders Pvt')!
    asAdmin(<AssignAgentPanel cheque={c} moveTo="with_agent" onDone={() => {}} />)
    const panel = await screen.findByTestId('assign-agent-panel')
    expect(within(panel).queryByRole('button', { name: /Keep on hold/ })).toBeNull()
    fireEvent.mouseDown(within(panel).getByRole('combobox'))
    fireEvent.click(await screen.findByTitle('Test Agent A'))
    await userEvent.click(within(panel).getByRole('button', { name: 'Hand to agent' }))
    await waitFor(async () => {
      const after = (await repo.listCheques()).find((x) => x.id === c.id)!
      expect(after.status).toBe('with_agent')
      expect(after.agentId).toBe('agent-1')
    })
  })
})

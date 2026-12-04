import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import Dashboard from '../src/features/Dashboard'
import RemarksPanel from '../src/features/RemarksPanel'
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

  it('ALLOWED_ROWS mirrors the 36 DB rows (migrations 0015 + 0018), 10 of them for agents', () => {
    expect(ALLOWED_ROWS).toHaveLength(36)
    expect(ALLOWED_ROWS.filter((r) => r.role === 'agent')).toHaveLength(10)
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

  it('admin adds a remark with a follow-up date; it is listed and saved on the cheque', async () => {
    const cheque = (await repo.listCheques()).find((c) => c.party.includes('Test Hardware'))!
    as('admin', <RemarksPanel cheque={cheque} onChanged={() => {}} />)
    const panel = await screen.findByTestId('remarks-panel')
    await userEvent.type(within(panel).getByLabelText('Remark'), 'Party promised cash on Friday')
    await userEvent.click(within(panel).getByLabelText('Set next follow-up date'))
    await userEvent.click(within(panel).getByRole('button', { name: 'Add remark' }))
    await waitFor(() =>
      expect(within(screen.getByTestId('remarks-list')).getByText('Party promised cash on Friday')).toBeInTheDocument(),
    )
    await waitFor(async () => expect((await repo.listCheques()).find((c) => c.id === cheque.id)!.nextActionDate).toBeTruthy())
  })

  it.each(['admin', 'agent'] as const)('tapping the card opens remarks and history for an %s (owner 2026-12-04)', async (role) => {
    as(role, <Dashboard />)
    const card = await cardFor('Test Hardware')
    expect(screen.queryByTestId('remarks-panel')).not.toBeInTheDocument()
    await userEvent.click(within(card).getByTestId('card-face'))
    expect(await screen.findByTestId('remarks-panel')).toBeInTheDocument()
  })

  it('a swipe, a long press and the actions button do not open remarks', async () => {
    as('admin', <Dashboard />)
    const card = await cardFor('Test Hardware')
    const face = within(card).getByTestId('card-face')
    fireEvent.pointerDown(face, { pointerId: 1, button: 0, clientX: 200, clientY: 40 })
    fireEvent.pointerMove(face, { pointerId: 1, clientX: 100, clientY: 40 })
    fireEvent.pointerUp(face, { pointerId: 1, clientX: 100, clientY: 40 })
    fireEvent.click(face)
    fireEvent.pointerDown(face, { pointerId: 2, button: 0, clientX: 40, clientY: 40 })
    await screen.findByRole('menu', undefined, { timeout: 2000 })
    fireEvent.pointerUp(face, { pointerId: 2, clientX: 40, clientY: 40 })
    fireEvent.click(face)
    await userEvent.keyboard('{Escape}')
    await userEvent.click(within(card).getByTestId('more-actions'))
    expect(screen.queryByTestId('remarks-panel')).not.toBeInTheDocument()
  })

  it('the swipe tray holds only Delete and Edit for an admin, and nothing for an agent (owner 2026-12-04)', async () => {
    const trayLabels = (card: HTMLElement) =>
      within(within(card).getByTestId('action-tray')).queryAllByRole('button').map((b) => b.textContent)
    const r = as('admin', <Dashboard />)
    const card = await cardFor('Test Hardware')
    expect(within(card).getByTestId('custody')).toHaveTextContent('On hold at office (no agent)')
    expect(trayLabels(card)).toEqual(['Delete', 'Edit'])
    r.unmount()
    as('agent', <Dashboard />)
    const agentCard = await cardFor('Test Hardware')
    expect(trayLabels(agentCard)).toEqual([])
    expect(within(agentCard).queryByTestId('more-actions')).not.toBeInTheDocument()
    expect(within(agentCard).queryByText(/swipe/)).not.toBeInTheDocument()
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

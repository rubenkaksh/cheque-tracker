import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import AgentsPage from '../src/features/AgentsPage'
import BanksPage from '../src/features/BanksPage'
import ChequeWidget from '../src/features/ChequeWidget'
import PartiesPage from '../src/features/PartiesPage'
import { setRepo, type Cheque, type ChequeRepo } from '../src/data/chequeRepo'
import type { ChequeStatus } from '../src/data/transitions'
import { AuthContext } from '../src/lib/auth'
import { makeFakeRepo } from './fakeRepo'
import { openOption } from './bsPick'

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

const dialog = async () => within(await screen.findByRole('dialog'))

describe('Agents tab and page', () => {
  let repo: ChequeRepo
  beforeEach(() => {
    repo = makeFakeRepo()
    setRepo(repo)
  })

  it('admin sees the Agents tab, agent does not', async () => {
    h.role = 'admin'
    const first = render(<App />)
    expect(await screen.findByRole('menuitem', { name: 'Agents' })).toBeInTheDocument()
    first.unmount()
    h.role = 'agent'
    render(<App />)
    await screen.findByTestId('user-menu')
    expect(screen.queryByRole('menuitem', { name: 'Agents' })).not.toBeInTheDocument()
  })

  it('lists, adds and toggles agents', async () => {
    await repo.createAgent({ email: 'a@test.invalid', password: 'longenough-pw', fullName: 'Test Agent One' })
    // agent-2 holds a seeded cheque; the agent added below becomes agent-3 and holds none
    await repo.createAgent({ email: 'z@test.invalid', password: 'longenough-pw', fullName: 'Test Agent Busy' })
    as('admin', <AgentsPage />)
    expect(await screen.findByRole('tab', { name: /Test Agent One/ })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Add agent' }))
    const d = await dialog()
    await userEvent.type(d.getByLabelText('Full name'), 'Test Agent Two')
    await userEvent.type(d.getByLabelText('Email'), 'b@test.invalid')
    await userEvent.type(d.getByLabelText('Password'), 'longenough-pw')
    await userEvent.click(d.getByRole('button', { name: 'Add agent' }))
    expect(await screen.findByRole('tab', { name: /Test Agent Two/ })).toBeInTheDocument()
    // remove (deactivate) an agent who holds nothing, then restore them
    await userEvent.click(screen.getByRole('tab', { name: /Test Agent Two/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Remove Test Agent Two' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Remove' }))
    const removed = await screen.findByTestId('removed-agents')
    expect(within(removed).getByText('Test Agent Two')).toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: /Test Agent Two/ })).toBeNull()
    await userEvent.click(within(removed).getByRole('button', { name: /Restore/ }))
    expect(await screen.findByRole('tab', { name: /Test Agent Two/ })).toBeInTheDocument()
  })

  it('shows Edge Function errors readably inside the popup', async () => {
    vi.spyOn(repo, 'createAgent').mockRejectedValue(new Error('A user with this email address has already been registered'))
    as('admin', <AgentsPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'Add agent' }))
    const d = await dialog()
    await userEvent.type(d.getByLabelText('Full name'), 'Test Agent Dup')
    await userEvent.type(d.getByLabelText('Email'), 'dup@test.invalid')
    await userEvent.type(d.getByLabelText('Password'), 'longenough-pw')
    await userEvent.click(d.getByRole('button', { name: 'Add agent' }))
    expect(await d.findByRole('alert')).toHaveTextContent('already been registered')
  })

  it('cannot remove yourself', async () => {
    vi.spyOn(repo, 'listAgents').mockResolvedValue([
      { id: 'u1', name: 'Test Self', active: true },
      { id: 'x2', name: 'Test Other', active: true },
    ])
    as('admin', <AgentsPage />)
    await userEvent.click(await screen.findByRole('tab', { name: /Test Self/ }))
    expect(screen.queryByRole('button', { name: 'Remove Test Self' })).toBeNull()
    await userEvent.click(screen.getByRole('tab', { name: /Test Other/ }))
    expect(screen.getByRole('button', { name: 'Remove Test Other' })).toBeEnabled()
  })
})

describe('editing cheques', () => {
  const base: Cheque = {
    id: 'w1',
    bank: 'Test Bank Himalaya',
    party: 'Test Mart',
    chequeNoNorm: 'ABCD1234',
    amountPaisa: 100000n,
    receivedDate: '2026-01-01',
    maturityDate: '2026-02-01',
    status: 'in_office',
    version: 3,
  }
  const widget = (status: ChequeStatus) => (
    <ChequeWidget cheque={{ ...base, status }} overdue={false} allowedTo={[]} onChanged={() => {}} />
  )

  it('Edit is hidden on terminal statuses and for agents', () => {
    for (const s of ['cleared', 'closed_full_cash', 'replaced', 'party_flagged'] as ChequeStatus[]) {
      const r = as('admin', widget(s))
      expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
      r.unmount()
    }
    const r = as('agent', widget('in_office'))
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
    r.unmount()
    as('admin', widget('in_office'))
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument()
  })
})

describe('editing banks and parties', () => {
  beforeEach(() => setRepo(makeFakeRepo()))

  it('edits a bank name', async () => {
    render(<BanksPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Test Bank Everest' }))
    const d = await dialog()
    const name = d.getByLabelText('Bank name')
    await userEvent.clear(name)
    await userEvent.type(name, 'Test Bank Renamed')
    await userEvent.click(d.getByRole('button', { name: 'Save bank' }))
    expect(await screen.findByText('Test Bank Renamed')).toBeInTheDocument()
  })

  it('shows a duplicate error when renaming a bank to an existing one', async () => {
    render(<BanksPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Test Bank Everest' }))
    const d = await dialog()
    const name = d.getByLabelText('Bank name')
    await userEvent.clear(name)
    await userEvent.type(name, 'test bank himalaya')
    await userEvent.click(d.getByRole('button', { name: 'Save bank' }))
    expect(await d.findByRole('alert')).toHaveTextContent(/duplicate bank/i)
  })

  it('shows a duplicate error when renaming a party to an existing one', async () => {
    render(<PartiesPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Test Mart' }))
    const d = await dialog()
    const name = d.getByLabelText('Party name')
    await userEvent.clear(name)
    await userEvent.type(name, 'TEST traders pvt')
    await userEvent.click(d.getByRole('button', { name: 'Save party' }))
    expect(await d.findByRole('alert')).toHaveTextContent(/duplicate party/i)
  })

  it('edits a party phone', async () => {
    render(<PartiesPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Test Mart' }))
    const d = await dialog()
    await userEvent.type(d.getByLabelText('Phone'), '9811111111')
    await userEvent.click(d.getByRole('button', { name: 'Save party' }))
    expect(await screen.findByText('9811111111')).toBeInTheDocument()
  })
})

void openOption

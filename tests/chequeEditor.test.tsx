import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import dayjs from 'dayjs'
import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Dashboard from '../src/features/Dashboard'
import NewChequePage, { NEW_STATUSES } from '../src/features/cheque/NewChequePage'
import { labelFor } from '../src/data/transitions'
import { addDays, setRepo, type ChequeRepo } from '../src/data/chequeRepo'
import { AuthContext } from '../src/lib/auth'
import { todayKathmandu } from '../src/lib/bsdate'
import { makeFakeRepo } from './fakeRepo'
import { pickCalendarAd } from './bsPick'

const h = vi.hoisted(() => ({ role: 'admin' as 'admin' | 'agent' }))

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

const dialog = async (name?: string) => within(await screen.findByRole('dialog', name ? { name } : undefined))
const typeInto = async (label: string, text: string) => {
  const el = await screen.findByLabelText(label, { selector: 'input,textarea' })
  await userEvent.clear(el)
  await userEvent.type(el, text)
}

describe('new cheque page', () => {
  let repo: ChequeRepo
  beforeEach(() => {
    repo = makeFakeRepo()
    setRepo(repo)
  })

  it('walks the owner order: party, bank, amount, cheque no, maturity, agent, then adds', async () => {
    const spy = vi.spyOn(repo, 'addCheque')
    as('admin', <NewChequePage onDone={() => {}} />)
    await typeInto('Party name', 'Test Party New{Enter}')
    const banks = await dialog('Bank / SACCOS')
    await userEvent.click(await banks.findByRole('option', { name: /Test Bank Himalaya/ }))
    await typeInto('Amount', '1500{Enter}')
    await typeInto('Cheque no', 'BS-001{Enter}')
    // Received date is pre-filled with today, so maturity comes next.
    const mat = await dialog('Maturity date')
    await userEvent.click(mat.getByRole('button', { name: '+15 days' }))
    const ag = await dialog('Agent')
    await userEvent.click(ag.getByRole('option', { name: /No agent/ }))
    const add = screen.getByTestId('add-cheque')
    await waitFor(() => expect(add).toHaveTextContent('Add cheque'))
    await userEvent.click(add)
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1))
    expect(spy.mock.calls[0][0]).toMatchObject({
      bankId: 'b1',
      party: 'Test Party New',
      chequeNo: 'BS001',
      amountPaisa: 150000n,
      receivedDate: todayKathmandu(),
      maturityDate: addDays(todayKathmandu(), 15),
      status: 'in_office',
    })
    // A fresh cheque, received date kept, ready for the next party.
    expect(await screen.findByText('Added now: 1')).toBeInTheDocument()
    expect(within(screen.getByTestId('added-list')).getByText('Test Party New')).toBeInTheDocument()
    expect(screen.getByLabelText('Party name', { selector: 'input' })).toHaveValue('')
    expect(within(screen.getByTestId('new-cheque')).getByTestId('received-date')).not.toHaveTextContent('Received date')
  })

  it('any field can be tapped first; Enter then moves to the next empty one', async () => {
    as('admin', <NewChequePage onDone={() => {}} />)
    await userEvent.click(await screen.findByTestId('slot-amount'))
    await typeInto('Amount', '250{Enter}')
    expect(await screen.findByLabelText('Cheque no', { selector: 'input' })).toHaveFocus()
    expect(screen.getByTestId('slot-amount')).toHaveTextContent('250')
  })

  it('Add on an incomplete cheque names what is missing and jumps to it', async () => {
    as('admin', <NewChequePage onDone={() => {}} />)
    await userEvent.keyboard('{Escape}')
    const add = screen.getByTestId('add-cheque')
    expect(add).toHaveTextContent("Needs 5 more fields")
    await userEvent.click(add)
    expect(await screen.findByLabelText('Party name', { selector: 'input' })).toBeInTheDocument()
    expect(screen.getByTestId('slot-error-bank')).toHaveTextContent('Bank is required')
  })

  it('shows a duplicate cheque on the cheque no line', async () => {
    as('admin', <NewChequePage onDone={() => {}} />)
    await typeInto('Party name', 'Test Traders Pvt{Enter}')
    await userEvent.click(await (await dialog('Bank / SACCOS')).findByRole('option', { name: /Test Bank Himalaya/ }))
    await typeInto('Amount', '1250{Enter}')
    await typeInto('Cheque no', '100001{Enter}')
    await userEvent.click((await dialog('Maturity date')).getByRole('button', { name: '+30 days' }))
    await userEvent.click((await dialog('Agent')).getByRole('option', { name: /No agent/ }))
    await userEvent.click(screen.getByTestId('add-cheque'))
    expect(await screen.findByTestId('slot-error-chequeNo')).toHaveTextContent(/duplicate cheque/i)
  })

  it('warns (non-blocking) about a maturity more than 6 months before received', async () => {
    as('admin', <NewChequePage onDone={() => {}} />)
    await userEvent.click(await screen.findByTestId('slot-maturityDate'))
    await dialog('Maturity date')
    await pickCalendarAd(dayjs(addDays(todayKathmandu(), -300)).format('YYYY-MM-DD'))
    expect(await screen.findByText(/more than 6 months before the received date/)).toBeInTheDocument()
  })

  it('admin picks a status on the wheel (T364): exactly the create statuses; picking updates the chip', async () => {
    as('admin', <NewChequePage onDone={() => {}} />)
    expect(await screen.findByTestId('status-chip')).toHaveTextContent('In office')
    await userEvent.click(screen.getByTestId('status-chip'))
    const wheel = await screen.findByTestId('status-wheel')
    const items = within(wheel).getAllByRole('menuitem')
    expect(items).toHaveLength(NEW_STATUSES.length)
    for (const s of NEW_STATUSES) expect(within(wheel).getByText(labelFor(s))).toBeInTheDocument()
    await userEvent.click(within(wheel).getByText(labelFor('paid_at_office')))
    await waitFor(() => expect(screen.getByTestId('status-chip')).toHaveTextContent(labelFor('paid_at_office')))
    expect(screen.queryByTestId('status-wheel')).not.toBeInTheDocument()
  })

  it('agent: own cheque, status With agent, no agent line to change, no bank add', async () => {
    as('agent', <NewChequePage onDone={() => {}} />)
    await screen.findByLabelText('Party name', { selector: 'input' })
    expect(screen.queryByTestId('status-chip')).not.toBeInTheDocument()
    expect(within(screen.getByTestId('new-cheque')).getByText('With agent')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Agent' })).not.toBeInTheDocument()
    await typeInto('Party name', 'Test Party Agent{Enter}')
    const banks = await dialog('Bank / SACCOS')
    await userEvent.type(banks.getByLabelText('Find bank'), 'Test Bank Nowhere')
    expect(banks.queryByRole('button', { name: /as bank/ })).not.toBeInTheDocument()
  })

  it('admin adds a bank from the bank sheet and it is picked', async () => {
    as('admin', <NewChequePage onDone={() => {}} />)
    await typeInto('Party name', 'Test Party X{Enter}')
    const banks = await dialog('Bank / SACCOS')
    await userEvent.type(banks.getByLabelText('Find bank'), 'Test Bank Quick')
    await userEvent.click(banks.getByRole('button', { name: /as bank/ }))
    await waitFor(() => expect(screen.getByTestId('slot-bank')).toHaveTextContent('Test Bank Quick'))
    expect((await repo.listBanks(true)).find((b) => b.name === 'Test Bank Quick')?.color).toMatch(/^#[0-9a-f]{6}$/)
  })
})

describe('new cheque from the app', () => {
  beforeEach(() => setRepo(makeFakeRepo()))

  it('Dashboard New cheque opens the page; leaving a half-filled cheque asks first', async () => {
    h.role = 'admin'
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'New cheque' }))
    await typeInto('Party name', 'Test Half{Enter}')
    await userEvent.keyboard('{Escape}')
    await userEvent.click(screen.getByRole('menuitem', { name: 'Dashboard' }))
    expect((await screen.findAllByText('Discard this cheque?')).length).toBeGreaterThan(0)
    await userEvent.click(screen.getByRole('button', { name: 'Keep filling' }))
    expect(screen.getByTestId('new-cheque')).toBeInTheDocument()
  })

  it('agents reach the page from the Dashboard button too', async () => {
    h.role = 'agent'
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'New cheque' }))
    expect(await screen.findByTestId('new-cheque')).toBeInTheDocument()
  })
})

describe('inline edit on the dashboard card', () => {
  let repo: ChequeRepo
  beforeEach(() => {
    repo = makeFakeRepo()
    setRepo(repo)
  })

  async function openEdit() {
    await screen.findAllByTestId('cheque-widget')
    await userEvent.type(screen.getByPlaceholderText('Party or cheque no'), 'Test Traders')
    const card = screen.getAllByTestId('cheque-widget')[0]
    await userEvent.click(within(card).getByRole('button', { name: 'Edit' }))
    await waitFor(() => expect(within(card).getByTestId('card-face')).toHaveAttribute('data-editing', 'true'))
    return card
  }

  it('sends only the changed field with the current version and refreshes the card', async () => {
    const spy = vi.spyOn(repo, 'updateCheque')
    as('admin', <Dashboard />)
    const card = await openEdit()
    await userEvent.click(within(card).getByTestId('slot-chequeNo'))
    await typeInto('Cheque no', 'NEW-5555{Enter}')
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1))
    expect(spy.mock.calls[0]).toEqual(['fake-1', 1, { chequeNo: 'NEW5555' }])
    expect(await screen.findByText('⑈NEW5555⑈')).toBeInTheDocument()
  })

  it('a second field save uses the new version', async () => {
    const spy = vi.spyOn(repo, 'updateCheque')
    as('admin', <Dashboard />)
    const card = await openEdit()
    await userEvent.click(within(card).getByTestId('slot-amount'))
    await typeInto('Amount', '2000{Enter}')
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1))
    await userEvent.click(within(card).getByTestId('slot-bank'))
    // antd titles share a mocked id in jsdom, so look for the option itself.
    await userEvent.click(await screen.findByRole('option', { name: /Test Bank Everest/ }))
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(2))
    expect(spy.mock.calls[0]).toEqual(['fake-1', 1, { amountPaisa: 200000n }])
    expect(spy.mock.calls[1]).toEqual(['fake-1', 2, { bankId: 'b2' }])
  })

  it('shows a version conflict on the field', async () => {
    vi.spyOn(repo, 'updateCheque').mockRejectedValue(new Error('This cheque was changed by someone else, reload'))
    as('admin', <Dashboard />)
    const card = await openEdit()
    await userEvent.click(within(card).getByTestId('slot-chequeNo'))
    await typeInto('Cheque no', 'NEW-5555{Enter}')
    expect(await within(card).findByTestId('slot-error-chequeNo')).toHaveTextContent('Changed by someone else, reloaded')
  })

  it('shows server errors on the field', async () => {
    vi.spyOn(repo, 'updateCheque').mockRejectedValue(new Error('amount cannot be below the amount already received'))
    as('admin', <Dashboard />)
    const card = await openEdit()
    await userEvent.click(within(card).getByTestId('slot-amount'))
    await typeInto('Amount', '10{Enter}')
    expect(await within(card).findByTestId('slot-error-amount')).toHaveTextContent('amount cannot be below')
  })

  it('refuses an invalid value without saving', async () => {
    const spy = vi.spyOn(repo, 'updateCheque')
    as('admin', <Dashboard />)
    const card = await openEdit()
    await userEvent.click(within(card).getByTestId('slot-chequeNo'))
    await typeInto('Cheque no', 'X{Enter}')
    expect(await within(card).findByTestId('slot-error-chequeNo')).toHaveTextContent(/4-20/)
    expect(spy).not.toHaveBeenCalled()
  })

  it('Done leaves edit mode', async () => {
    as('admin', <Dashboard />)
    const card = await openEdit()
    await userEvent.click(within(card).getByTestId('edit-done'))
    expect(within(card).getByTestId('card-face')).not.toHaveAttribute('data-editing')
    expect(within(card).queryByTestId('slot-party')).not.toBeInTheDocument()
  })
})

describe('bank colour', () => {
  beforeEach(() => setRepo(makeFakeRepo()))

  it('tints only the bank name; no banner', async () => {
    as('admin', <Dashboard />)
    await screen.findAllByTestId('cheque-widget')
    await userEvent.type(screen.getByPlaceholderText('Party or cheque no'), 'Test Traders')
    const card = screen.getAllByTestId('cheque-widget')[0]
    expect(within(card).queryByTestId('bank-banner')).not.toBeInTheDocument()
    expect(within(card).getByTestId('bank-name')).toHaveStyle({ background: '#174d3c' })
  })
})

describe('party field has a single border (T360 / T452)', () => {
  beforeEach(() => setRepo(makeFakeRepo()))

  it('create page: party AutoComplete is borderless and the pay-line is hidden while typing', async () => {
    as('admin', <NewChequePage onDone={() => {}} />)
    const slot = await screen.findByTestId('slot-party')
    const select = slot.querySelector('.ant-select')
    expect(select).not.toBeNull()
    expect(select!.className).toMatch(/ant-select-(borderless|variant-borderless)/)
    expect(screen.getByTestId('pay-line').className).not.toMatch(/border-b/)
  })

  it('pay-line returns when the party slot is not active', async () => {
    as('admin', <NewChequePage onDone={() => {}} />)
    await typeInto('Party name', 'Test Half{Enter}')
    await waitFor(() => expect(screen.getByTestId('pay-line').className).toMatch(/border-b/))
  })
})

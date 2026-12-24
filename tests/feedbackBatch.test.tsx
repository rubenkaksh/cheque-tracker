import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Modal } from 'antd'
import AgentsPage from '../src/features/AgentsPage'
import BanksPage from '../src/features/BanksPage'
import ChequeTable from '../src/features/ChequeTable'
import Dashboard from '../src/features/Dashboard'
import PartiesPage from '../src/features/PartiesPage'
import { setRepo, type Cheque, type ChequeRepo } from '../src/data/chequeRepo'
import { formatAdAsBs } from '../src/lib/bsdate'
import { AuthContext } from '../src/lib/auth'
import { makeFakeRepo } from './fakeRepo'

const asAdmin = (ui: React.ReactElement) =>
  render(
    <AuthContext.Provider value={{ session: null, role: 'admin', loading: false, signOut: async () => {} }}>{ui}</AuthContext.Provider>,
  )

let repo: ChequeRepo
beforeEach(async () => {
  localStorage.clear()
  repo = makeFakeRepo('admin')
  await repo.createAgent({ email: 'a@test.invalid', password: 'longenough-pw', fullName: 'Test Agent A' })
  setRepo(repo)
})
afterEach(async () => {
  await act(async () => Modal.destroyAll())
  vi.unstubAllEnvs()
})

/** The confirm box (antd static modals linger in jsdom, so look for this one's title). */
async function confirmDelete(name: string) {
  await screen.findAllByText(`Delete ${name}?`)
  const ok = screen.getAllByRole('button', { name: /^Delete$/ })
  await userEvent.click(ok[ok.length - 1])
}

const pickView = (name: 'List' | 'Table') => userEvent.click(screen.getByTitle(name))

describe('cards or table on every tab (owner 2026-12-03)', () => {
  it('dashboard: Today can be a table, All can be cards, and each tab remembers', async () => {
    const first = asAdmin(<Dashboard />)
    await screen.findByTestId('cheque-list')
    await pickView('Table')
    expect(screen.getByTestId('cheque-table')).toBeInTheDocument()
    await userEvent.click(screen.getByText('All'))
    expect(screen.getByTestId('cheque-table')).toBeInTheDocument()
    await pickView('List')
    expect(screen.getByTestId('cheque-list')).toBeInTheDocument()
    first.unmount()
    asAdmin(<Dashboard />)
    expect(await screen.findByTestId('cheque-table')).toBeInTheDocument()
  })

  it('agents: Today can be a table, This month can be cards', async () => {
    asAdmin(<AgentsPage />)
    await userEvent.click(await screen.findByText('Needs action'))
    await screen.findByTestId('today-all')
    await pickView('Table')
    expect(within(screen.getByTestId('today-all')).getByTestId('cheque-table')).toBeInTheDocument()
    await userEvent.click(screen.getByText('This month'))
    await pickView('List')
    const month = screen.getByTestId('month-all')
    expect(within(month).queryByTestId('cheque-table')).toBeNull()
    expect(within(month).getByTestId('agent-cards')).toHaveAttribute('data-layout', 'list')
  })
})

describe('table grouped by maturity date', () => {
  it('one heading per date, a running number, the received date, no cheque number', async () => {
    const all = await repo.listCheques()
    const [a, b] = all
    const two: Cheque[] = [a, { ...b, maturityDate: a.maturityDate }]
    render(<ChequeTable cheques={two} />)
    const table = screen.getByTestId('cheque-table')
    const headings = within(table).getAllByTestId('date-row')
    expect(headings).toHaveLength(1)
    expect(headings[0]).toHaveTextContent(formatAdAsBs(a.maturityDate))
    expect(headings[0]).toHaveTextContent('2 cheques')
    expect(table).toHaveTextContent(formatAdAsBs(a.receivedDate))
    expect(table).not.toHaveTextContent(a.chequeNoNorm)
    const rows = table.querySelectorAll('tbody tr[data-row-key]:not([data-testid="date-row"])')
    expect(Array.from(rows, (r) => r.querySelector('td')!.textContent)).toEqual(['1', '2'])
  })
})

describe('hide paid in full', () => {
  it('the filter switch drops paid cheques from All and is remembered on the agents screen', async () => {
    const paid = (await repo.listCheques()).find((c) => c.agentId) ?? (await repo.listCheques())[0]
    const rows = (await repo.listCheques()).map((c) => (c.id === paid.id ? { ...c, status: 'closed_full_cash' as const } : c))
    setRepo({ ...repo, listCheques: async () => rows })
    const first = asAdmin(<Dashboard />)
    await userEvent.click(await screen.findByText('All'))
    expect(screen.getByTestId('cheque-table')).toHaveTextContent(paid.party)
    await userEvent.click(screen.getByRole('button', { name: /filter/i }))
    await userEvent.click(await screen.findByRole('switch', { name: 'Hide paid in full' }))
    expect(screen.getByTestId('cheque-table')).not.toHaveTextContent(paid.party)
    first.unmount()
    expect(localStorage.getItem('ct.hidePaid')).toBe('on')
  })
})

describe('delete a bank or party only while unused', () => {
  it('a bank with cheques says how many and is kept', async () => {
    const spy = vi.spyOn(repo, 'deleteBank')
    const used = (await repo.listCheques())[0].bank
    await repo.addBank({ name: used, kind: 'bank' }).catch(() => {})
    setRepo(repo)
    asAdmin(<BanksPage />)
    const buttons = await screen.findAllByRole('button', { name: /^Delete / })
    const target = buttons.find((x) => x.getAttribute('aria-label') === `Delete ${used}`)
    if (!target) throw new Error(`fake repo has no bank row for ${used}`)
    await userEvent.click(target)
    expect((await screen.findAllByText(`${used} cannot be deleted`)).length).toBeGreaterThan(0)
    expect(document.body).toHaveTextContent(/\d+ cheques? uses? this bank/)
    expect(spy).not.toHaveBeenCalled()
  })

  it('an unused bank is deleted after a confirm', async () => {
    await repo.addBank({ name: 'Spare Bank', kind: 'bank' })
    asAdmin(<BanksPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Spare Bank' }))
    await confirmDelete('Spare Bank')
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Edit Spare Bank' })).toBeNull())
    expect((await repo.listBanks(true)).some((b) => b.name === 'Spare Bank')).toBe(false)
  })

  it('party delete stays hidden until the migration is switched on', async () => {
    await repo.addParty({ name: 'Spare Party' })
    const first = asAdmin(<PartiesPage />)
    await screen.findByRole('button', { name: 'Edit Spare Party' })
    expect(screen.queryByRole('button', { name: 'Delete Spare Party' })).toBeNull()
    first.unmount()
    vi.stubEnv('VITE_PARTY_DELETE', 'on')
    asAdmin(<PartiesPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Spare Party' }))
    await confirmDelete('Spare Party')
    await waitFor(async () => expect((await repo.listParties()).some((p) => p.name === 'Spare Party')).toBe(false))
  })
})

import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Modal } from 'antd'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import Dashboard from '../src/features/Dashboard'
import AgentsPage from '../src/features/AgentsPage'
import { commonTargets, planHandover } from '../src/features/bulk/bulkActions'
import { addDays, setRepo, type Cheque, type ChequeRepo } from '../src/data/chequeRepo'
import { ALLOWED_ROWS, multiHopPaths, transitionsFor, type ChequeStatus } from '../src/data/transitions'
import { formatAdAsBs, todayKathmandu } from '../src/lib/bsdate'
import { AuthContext } from '../src/lib/auth'
import { makeFakeRepo } from './fakeRepo'

const asAdmin = (ui: React.ReactElement) =>
  render(
    <AuthContext.Provider value={{ session: null, role: 'admin', loading: false, signOut: async () => {} }}>
      {ui}
    </AuthContext.Provider>,
  )

const tomorrow = () => addDays(todayKathmandu(), 1)
let repo: ChequeRepo

async function seed() {
  localStorage.clear()
  repo = makeFakeRepo()
  for (const n of ['A', 'B', 'C']) await repo.createAgent({ email: `${n}@test.invalid`, password: 'longenough-pw', fullName: `Test Agent ${n}` })
  setRepo(repo)
}

const addTomorrow = () =>
  repo.addCheque({
    bankId: 'b1', party: 'Test Morrow', chequeNo: '900002', amountPaisa: 700000n,
    receivedDate: addDays(todayKathmandu(), -1), maturityDate: tomorrow(), status: 'with_agent', agentId: 'agent-1',
  } as never)

const find = async (no: string) => (await repo.listCheques()).find((c) => c.chequeNoNorm === no)
const bar = () => screen.getByTestId('bulk-bar')
const barButton = (name: RegExp) => within(bar()).getByRole('button', { name })

async function startAll() {
  await screen.findByText('Test Agro')
  await userEvent.click(screen.getByTestId('select-start'))
  await userEvent.click(screen.getByRole('checkbox', { name: 'Select all' }))
}

beforeEach(seed)
afterEach(async () => {
  await act(async () => {
    Modal.destroyAll()
    await new Promise((r) => setTimeout(r, 50))
  })
})

describe('Tomorrow section', () => {
  it('dashboard: empty state, and the Today count stays today-only', async () => {
    asAdmin(<Dashboard />)
    const section = await screen.findByTestId('tomorrow-section')
    expect(section).toHaveTextContent('Nothing matures tomorrow')
    expect(section).toHaveTextContent(formatAdAsBs(tomorrow()))
    expect(section).toHaveTextContent('0 cheques')
  })

  it('dashboard: lists tomorrow with count and total, filtered by the search, and select all covers it', async () => {
    await addTomorrow()
    asAdmin(<Dashboard />)
    const section = await screen.findByTestId('tomorrow-section')
    expect(within(section).getByText('Test Morrow')).toBeInTheDocument()
    expect(section).toHaveTextContent('1 cheque · NPR 7,000')
    expect(screen.getByText('Today', { selector: '.ant-statistic-title' }).closest('.ant-statistic')).toHaveTextContent(/Today\s*2/)
    await startAll()
    expect(bar()).toHaveTextContent('3 selected')
    await userEvent.type(screen.getByPlaceholderText('Party or cheque no'), 'Morrow')
    expect(bar()).toHaveTextContent('1 selected · Total NPR 7,000')
  })

  it('agents page: all dates includes tomorrow for the selected agent', async () => {
    await addTomorrow()
    asAdmin(<AgentsPage />)
    await screen.findByTestId('today-all')
    expect(within(screen.getByTestId('today-all')).queryByText('Test Morrow')).toBeNull()
    await userEvent.click(screen.getByText('All'))
    expect(within(screen.getByTestId('all-all')).getByText('Test Morrow')).toBeInTheDocument()
    await userEvent.click(screen.getByTestId('agent-chip-agent-1'))
    expect(within(screen.getByTestId('all-agent-1')).getByText('Test Morrow')).toBeInTheDocument()
    await userEvent.click(screen.getByTestId('agent-chip-agent-3'))
    expect(screen.getByTestId('all-agent-3')).not.toHaveTextContent('Test Morrow')
  })
})

describe('Select mode', () => {
  it('cards: tap toggles an inert card; bar shows count and total; tab change leaves', async () => {
    asAdmin(<Dashboard />)
    await screen.findByText('Test Agro')
    await userEvent.click(screen.getByTestId('select-start'))
    expect(bar()).toHaveTextContent('0 selected · Total NPR 0')
    expect(barButton(/Share/)).toBeDisabled()
    expect(screen.getAllByTestId('cheque-widget')[0].parentElement).toHaveAttribute('inert')
    await userEvent.click(screen.getByRole('checkbox', { name: /Select Test Agro/ }))
    expect(bar()).toHaveTextContent('1 selected · Total NPR 99,999')
    expect(screen.getByRole('checkbox', { name: 'Select all' })).toBePartiallyChecked()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select all' }))
    expect(bar()).toHaveTextContent('2 selected · Total NPR 2,24,999')
    await userEvent.click(screen.getByText('This month', { exact: false, selector: '.ant-segmented-item-label span' }))
    expect(screen.queryByTestId('bulk-bar')).toBeNull()
  })

  it('table: a row tap toggles and opens no card; no delete column', async () => {
    asAdmin(<Dashboard />)
    await screen.findByText('Test Agro')
    await userEvent.click(screen.getByTitle('Table'))
    await userEvent.click(screen.getByTestId('select-start'))
    expect(screen.queryByRole('button', { name: /Delete Test/ })).toBeNull()
    await userEvent.click(screen.getByText('Test Agro'))
    expect(bar()).toHaveTextContent('1 selected')
    expect(screen.queryByTestId('cheque-widget')).toBeNull()
    await userEvent.click(screen.getByRole('checkbox', { name: /Select Test Agro/ }))
    expect(bar()).toHaveTextContent('0 selected')
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select all' }))
    expect(bar()).toHaveTextContent('2 selected')
    await userEvent.click(screen.getByRole('button', { name: /Cancel/ }))
    expect(screen.queryByTestId('bulk-bar')).toBeNull()
  })

  it('agents page: changing the chip leaves select mode', async () => {
    asAdmin(<AgentsPage />)
    await screen.findByTestId('today-all')
    await userEvent.click(screen.getByText('All'))
    await startAll()
    expect(bar()).toHaveTextContent('2 selected')
    await userEvent.click(screen.getByTestId('agent-chip-agent-1'))
    expect(screen.queryByTestId('bulk-bar')).toBeNull()
  })
})

describe('Bulk actions', () => {
  it('hand to agent skips the cheque the agent already holds', async () => {
    asAdmin(<Dashboard />)
    await startAll()
    await userEvent.click(barButton(/Hand to agent/))
    await userEvent.click(await screen.findByRole('combobox', { name: 'Agent' }))
    await userEvent.click(await screen.findByText('Test Agent B', { selector: '.ant-select-item-option-content' }))
    const plan = screen.getByTestId('handover-plan')
    expect(plan).toHaveTextContent('1 cheque will be handed over.')
    expect(plan).toHaveTextContent('Test Agro · 100006: already held by this agent')
    await userEvent.click(screen.getByRole('button', { name: /Hand over 1 cheque/ }))
    await waitFor(() => expect(screen.queryByTestId('bulk-bar')).toBeNull())
    expect(await find('100001')).toMatchObject({ status: 'with_agent', agentId: 'agent-2' })
    expect(await find('100006')).toMatchObject({ version: 1 })
  })

  it('change status offers only common targets and moves them', async () => {
    asAdmin(<Dashboard />)
    await startAll()
    await userEvent.click(barButton(/Change status/))
    const group = await screen.findByRole('group', { name: 'New status' })
    expect(within(group).queryByRole('button', { name: /In office/ })).toBeNull()
    expect(within(group).queryByRole('button', { name: /With agent|Partial cash|Replaced/ })).toBeNull()
    await userEvent.click(within(group).getByRole('button', { name: /Deposited/ }))
    await userEvent.click(screen.getByRole('button', { name: /Move 2 cheques to Deposited/ }))
    await waitFor(() => expect(screen.queryByTestId('bulk-bar')).toBeNull())
    expect((await find('100001'))?.status).toBe('deposited')
    expect((await find('100006'))?.status).toBe('deposited')
  })

  it('bounce asks a note and a follow-up date, applied to all', async () => {
    asAdmin(<Dashboard />)
    await startAll()
    await userEvent.click(barButton(/Change status/))
    await userEvent.click(within(await screen.findByRole('group', { name: 'New status' })).getByRole('button', { name: /Bounced/ }))
    await userEvent.type(screen.getByRole('textbox', { name: /Note/ }), 'no funds')
    await userEvent.click(screen.getByRole('button', { name: /Move 2 cheques to Bounced/ }))
    await waitFor(() => expect(screen.queryByTestId('bulk-bar')).toBeNull())
    expect(await find('100001')).toMatchObject({ status: 'bounced', nextActionDate: addDays(todayKathmandu(), 7) })
  })

  it('delete asks first, then deletes each', async () => {
    asAdmin(<Dashboard />)
    await startAll()
    await userEvent.click(barButton(/Delete/))
    const box = await screen.findByRole('dialog')
    expect(box).toHaveTextContent('Delete 2 cheques?')
    expect(box).toHaveTextContent('Total NPR 2,24,999')
    await userEvent.click(within(box).getByRole('button', { name: /Delete$/ }))
    await waitFor(() => expect(screen.queryByTestId('bulk-bar')).toBeNull())
    expect(await find('100001')).toBeUndefined()
    expect(await find('100006')).toBeUndefined()
  })

  it('a failure does not stop the rest; only the failed one stays selected', async () => {
    const real = repo.deleteCheque.bind(repo)
    repo.deleteCheque = async (id, v) => {
      if (id === 'fake-1') throw new Error('server said no')
      return real(id, v)
    }
    asAdmin(<Dashboard />)
    await startAll()
    await userEvent.click(barButton(/Delete/))
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /Delete$/ }))
    const failures = await screen.findByTestId('bulk-failures')
    expect(failures).toHaveTextContent('Test Traders Pvt · 100001: server said no')
    expect(failures).toHaveTextContent('1 succeeded.')
    expect(bar()).toHaveTextContent('1 selected · Total NPR 1,25,000')
    expect(await find('100006')).toBeUndefined()
  })
})

describe('bulk planning', () => {
  const specFor = (c: Cheque) => ({ allowedTo: transitionsFor('admin')[c.status], pathTo: multiHopPaths('admin', c.status, ALLOWED_ROWS) })
  const mk = (id: string, status: ChequeStatus, agentId?: string) => ({ id, status, agentId }) as Cheque

  it('planHandover: move, reassign, and the two skip reasons', () => {
    const plan = planHandover(
      [mk('office', 'in_office'), mk('bounced', 'bounced', 'a2'), mk('new', 'with_agent', 'a2'), mk('mine', 'with_agent', 'a1'), mk('bank', 'deposited')],
      'a1',
      specFor,
    )
    expect(plan.steps.map((s) => [s.cheque.id, s.kind])).toEqual([['office', 'move'], ['bounced', 'reassign'], ['new', 'reassign']])
    expect(plan.skipped.map((s) => [s.cheque.id, s.reason])).toEqual([['mine', 'held'], ['bank', 'status']])
  })

  it('commonTargets: no paid-in-full for cash-stage cheques, and nothing in common is empty', () => {
    expect(commonTargets([mk('1', 'deposited')], specFor)).toContain('closed_full_cash')
    const mixed = commonTargets([mk('1', 'deposited'), mk('2', 'bounced')], specFor)
    expect(mixed).not.toContain('closed_full_cash')
    expect(mixed).not.toContain('partial_cash')
    expect(commonTargets([mk('1', 'closed_full_cash'), mk('2', 'in_office')], specFor)).toEqual([])
    expect(commonTargets([], specFor)).toEqual([])
  })
})

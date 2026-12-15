import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import AgentsPage from '../src/features/AgentsPage'
import Dashboard from '../src/features/Dashboard'
import TomorrowSection from '../src/features/TomorrowSection'
import { setRepo, type Cheque, type ChequeRepo } from '../src/data/chequeRepo'
import { isPartPaid, outstandingOf } from '../src/lib/balance'
import { todayKathmandu } from '../src/lib/bsdate'
import { AuthContext } from '../src/lib/auth'
import { makeFakeRepo } from './fakeRepo'

const asAdmin = (ui: React.ReactElement) =>
  render(
    <AuthContext.Provider value={{ session: null, role: 'admin', loading: false, signOut: async () => {} }}>
      {ui}
    </AuthContext.Provider>,
  )

/** A bare cheque: 100,000 paisa (NPR 1,000), no payments unless a case says otherwise. */
const face = (over: Partial<Cheque>): Cheque => ({
  id: 'c1',
  bank: 'Test Bank',
  party: 'Test Party',
  chequeNoNorm: '100001',
  amountPaisa: 100000n,
  receivedDate: '2026-12-01',
  maturityDate: '2026-12-20',
  status: 'in_office',
  version: 1,
  ...over,
})

describe('outstandingOf and isPartPaid', () => {
  it('no payments: the whole face amount is still outstanding, not part-paid', () => {
    const c = face({})
    expect(outstandingOf(c)).toBe(100000n)
    expect(isPartPaid(c)).toBe(false)
  })

  it('part payment: what is left is outstanding, and the cheque is part-paid', () => {
    const c = face({ receivedPaisa: 40000n })
    expect(outstandingOf(c)).toBe(60000n)
    expect(isPartPaid(c)).toBe(true)
  })

  it('paid in full: nothing outstanding, even though money came in', () => {
    const c = face({ status: 'closed_full_cash', receivedPaisa: 100000n })
    expect(outstandingOf(c)).toBe(0n)
    expect(isPartPaid(c)).toBe(false)
  })

  it('replaced: nothing outstanding on the old cheque', () => {
    const c = face({ status: 'replaced', receivedPaisa: 40000n })
    expect(outstandingOf(c)).toBe(0n)
    expect(isPartPaid(c)).toBe(false)
  })

  it('closed without a receipt (Full on a New cheque) still owes nothing', () => {
    const c = face({ status: 'closed_full_cash' })
    expect(outstandingOf(c)).toBe(0n)
    expect(isPartPaid(c)).toBe(false)
  })
})

describe('the card of a part-paid cheque', () => {
  beforeEach(async () => {
    const repo: ChequeRepo = makeFakeRepo()
    // fake-5: Test Hardware, NPR 22,000, bounced -> NPR 10,000 paid
    await repo.recordReceipt({ chequeId: 'fake-5', amountPaisa: 1000000n, method: 'cash', receivedOn: todayKathmandu() })
    setRepo(repo)
  })

  async function cardFor(party: string) {
    asAdmin(<Dashboard />)
    await screen.findAllByTestId('cheque-widget')
    await userEvent.type(screen.getByPlaceholderText('Party or cheque no'), party)
    const cards = await screen.findAllByTestId('cheque-widget')
    return cards[0]
  }

  it('shows Remaining, the face and the paid under the amount row', async () => {
    const card = await cardFor('Test Hardware')
    expect(within(card).getByText('Remaining')).toBeInTheDocument()
    expect(within(card).getByText('NPR 12,000')).toBeInTheDocument()
    expect(within(card).getByText('Cheque NPR 22,000 · paid NPR 10,000')).toBeInTheDocument()
  })

  it('a cheque with no payments is exactly as before: no Remaining anywhere', async () => {
    const card = await cardFor('Test Traders')
    expect(within(card).queryByText('Remaining')).not.toBeInTheDocument()
    expect(within(card).queryByText(/paid/)).not.toBeInTheDocument()
    expect(within(card).getByText('NPR 1,25,000')).toBeInTheDocument()
  })
})

describe('the table: Amount cells, footer and date headings', () => {
  beforeEach(async () => {
    const repo: ChequeRepo = makeFakeRepo()
    await repo.recordReceipt({ chequeId: 'fake-5', amountPaisa: 1000000n, method: 'cash', receivedOn: todayKathmandu() })
    setRepo(repo)
  })

  async function allTable() {
    asAdmin(<Dashboard />)
    await screen.findAllByTestId('cheque-widget')
    await userEvent.click(screen.getByText('All'))
    return screen.findByTestId('cheque-table')
  }

  it('the row keeps the cheque amount and adds Remaining under it', async () => {
    const table = await allTable()
    expect(within(table).getByText('Remaining NPR 12,000')).toBeInTheDocument()
    // the face amount is still there next to it (the date heading repeats it, so look in the row)
    const row = within(table).getByText('Remaining NPR 12,000').closest('tr')!
    expect(within(row).getByText('NPR 22,000')).toBeInTheDocument()
  })

  it('the footer says Cheques and Still due when they differ', async () => {
    const table = await allTable()
    const foot = within(table).getByTestId('cheque-table-total')
    // face total 6,92,749; NPR 10,000 has been paid, so 6,82,749 is still due
    expect(foot).toHaveTextContent('Cheques NPR 6,92,749')
    expect(foot).toHaveTextContent('Still due NPR 6,82,749')
  })

  it('the date heading keeps its face subtotal and adds Still due', async () => {
    const table = await allTable()
    const overdue = within(table)
      .getAllByTestId('date-row')
      .find((r) => r.textContent?.includes('Overdue'))
    expect(overdue).toBeDefined()
    expect(overdue).toHaveTextContent('NPR 22,000')
    expect(overdue).toHaveTextContent('Still due NPR 12,000')
  })
})

describe('Agents page counts only what is owed', () => {
  it('Amount due and the need-action line subtract the payments', async () => {
    const repo: ChequeRepo = makeFakeRepo()
    for (const n of ['A', 'B']) {
      await repo.createAgent({ email: n + '@test.invalid', password: 'longenough-pw', fullName: 'Test Agent ' + n })
    }
    // fake-2: Test Mart, NPR 48,500 with Test Agent A, matures 3 days ago
    await repo.recordReceipt({ chequeId: 'fake-2', amountPaisa: 2000000n, method: 'cash', receivedOn: todayKathmandu() })
    setRepo(repo)
    asAdmin(<AgentsPage />)
    // the panel appears once agents and cheques have loaded
    const panel = await screen.findByTestId('agent-panel-all')
    const summary = screen.getByTestId('with-agents-summary')
    // 48,500 - 20,000 = 28,500 owed, plus Test Agro's 99,999
    expect(summary).toHaveTextContent('Amount due')
    expect(summary).toHaveTextContent('NPR 1,28,499')
    expect(panel).toHaveTextContent('need action today · NPR 1,28,499')
  })

  it('the unassigned list shows Remaining with the face under it, never a strikethrough', async () => {
    const repo: ChequeRepo = makeFakeRepo()
    await repo.addCheque({
      bankId: 'b1',
      party: 'Test Loose',
      chequeNo: '900007',
      amountPaisa: 300000n,
      receivedDate: todayKathmandu(),
      maturityDate: todayKathmandu(),
      status: 'with_agent',
    })
    await repo.recordReceipt({ chequeId: 'fake-7', amountPaisa: 100000n, method: 'cash', receivedOn: todayKathmandu() })
    // a payment moves it to partial_cash; put it back out with no agent named
    await repo.adminResetStatus('fake-7', 'with_agent', 2, 'sent out again')
    setRepo(repo)
    asAdmin(<AgentsPage />)
    const alert = await screen.findByTestId('unassigned-with-agent')
    expect(alert).toHaveTextContent('Remaining NPR 2,000')
    expect(alert).toHaveTextContent('cheque NPR 3,000')
    expect(alert.querySelector('.line-through')).toBeNull()
  })
})

describe('the Tomorrow header', () => {
  const show = (cheques: Cheque[]) =>
    render(
      <TomorrowSection date="2026-12-16" cheques={cheques}>
        {null}
      </TomorrowSection>,
    )

  it('counts only what is still due when a cheque is part-paid', () => {
    show([face({ receivedPaisa: 40000n }), face({ id: 'c2' })])
    expect(screen.getByTestId('tomorrow-section')).toHaveTextContent('2 cheques · Still due NPR 1,600')
  })

  it('is unchanged when nothing has been paid', () => {
    show([face({})])
    expect(screen.getByTestId('tomorrow-section')).toHaveTextContent('1 cheque · NPR 1,000')
  })
})

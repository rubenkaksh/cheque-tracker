import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import Dashboard from '../src/features/Dashboard'
import { setRepo } from '../src/data/chequeRepo'
import { todayKathmandu } from '../src/lib/bsdate'
import { AuthContext } from '../src/lib/auth'
import { makeFakeRepo } from './fakeRepo'

const asAdmin = (ui: React.ReactElement) =>
  render(
    <AuthContext.Provider value={{ session: null, role: 'admin', loading: false, signOut: async () => {} }}>
      {ui}
    </AuthContext.Provider>,
  )

describe('Dashboard', () => {
  beforeEach(() => setRepo(makeFakeRepo()))

  it("renders today's date", () => {
    asAdmin(<Dashboard />)
    expect(screen.getByTestId('today')).toHaveTextContent(todayKathmandu())
  })

  it('filter narrows the list', async () => {
    asAdmin(<Dashboard />)
    await screen.findAllByTestId('cheque-widget')
    const before = screen.getAllByTestId('cheque-widget').length
    await userEvent.type(screen.getByPlaceholderText('Party or cheque no'), 'Test Agro')
    const after = screen.getAllByTestId('cheque-widget').length
    expect(after).toBeLessThan(before)
    expect(after).toBe(1)
  })

  it('right-click on a card opens the move menu; picking Deposited moves it and the tag changes', async () => {
    asAdmin(<Dashboard />)
    await screen.findAllByTestId('cheque-widget')
    await userEvent.type(screen.getByPlaceholderText('Party or cheque no'), 'Test Traders')
    const card = screen.getAllByTestId('cheque-widget')[0]
    expect(within(card).getByText('In office')).toBeInTheDocument()
    fireEvent.contextMenu(within(card).getByTestId('card-face'), { clientX: 40, clientY: 40 })
    const menu = await screen.findByRole('menu')
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Deposited' }))
    await waitFor(() =>
      expect(within(screen.getAllByTestId('cheque-widget')[0]).getByText('Deposited')).toBeInTheDocument(),
    )
  })
})

describe('Dashboard search covers every tab', () => {
  let repo: ReturnType<typeof makeFakeRepo>
  beforeEach(async () => {
    repo = makeFakeRepo()
    // Test Hardware matures 12 days ago, so the Today tab does not list it
    await repo.recordReceipt({ chequeId: 'fake-5', amountPaisa: 500000n, method: 'cash', receivedOn: todayKathmandu() })
    setRepo(repo)
  })

  it.each(['Test Hardware', '100005'])('finds a part-paid cheque from the Today tab by "%s"', async (text) => {
    asAdmin(<Dashboard />)
    await screen.findAllByTestId('cheque-widget')
    expect(screen.queryByText('Test Hardware')).not.toBeInTheDocument()
    const box = screen.getByPlaceholderText('Party or cheque no')
    await userEvent.type(box, text)
    const cards = screen.getAllByTestId('cheque-widget')
    expect(cards).toHaveLength(1)
    expect(within(cards[0]).getByText('Test Hardware')).toBeInTheDocument()
    expect(screen.getByText('Searching all cheques')).toBeInTheDocument()
    expect(screen.queryByTestId('tomorrow-section')).not.toBeInTheDocument()
    await userEvent.click(screen.getByTestId('open-filters'))
    expect(await screen.findByRole('button', { name: 'Show 1 cheque' })).toBeInTheDocument()
    await userEvent.clear(box)
    expect(screen.queryByText('Searching all cheques')).not.toBeInTheDocument()
    expect(screen.queryByText('Test Hardware')).not.toBeInTheDocument()
    expect(screen.getByTestId('tomorrow-section')).toBeInTheDocument()
  })

  it.each(['33500', '33,500', 'NPR 33,500', 'Remaining NPR 33,500', 'Remaining NPR 33,500.00'])(
    'finds a part-paid cheque by exact remaining balance using "%s"',
    async (text) => {
      await repo.recordReceipt({ chequeId: 'fake-2', amountPaisa: 1500000n, method: 'cash', receivedOn: todayKathmandu() })
      asAdmin(<Dashboard />)
      await screen.findAllByTestId('cheque-widget')
      await userEvent.type(screen.getByPlaceholderText('Party or cheque no'), text)
      const cards = screen.getAllByTestId('cheque-widget')
      expect(cards).toHaveLength(1)
      expect(within(cards[0]).getByText('Test Mart')).toBeInTheDocument()
    },
  )

  it.each(['Today', 'Bounced', 'This month', 'All'])(
    'finds the remaining balance from the %s tab',
    async (tab) => {
      await repo.recordReceipt({ chequeId: 'fake-2', amountPaisa: 1500000n, method: 'cash', receivedOn: todayKathmandu() })
      asAdmin(<Dashboard />)
      await screen.findAllByTestId('cheque-widget')
      if (tab !== 'Today') await userEvent.click(screen.getByText(tab, { selector: '.ant-segmented-item-label, .ant-segmented-item-label *' }))
      await userEvent.type(screen.getByPlaceholderText('Party or cheque no'), 'NPR 33,500')
      expect(screen.getByText('Test Mart')).toBeInTheDocument()
    },
  )

  it.each(['33,499.99', '33,500.01'])(
    'does not treat a near balance query as a match for "%s"',
    async (text) => {
      await repo.recordReceipt({ chequeId: 'fake-2', amountPaisa: 1500000n, method: 'cash', receivedOn: todayKathmandu() })
      asAdmin(<Dashboard />)
      await screen.findAllByTestId('cheque-widget')
      await userEvent.type(screen.getByPlaceholderText('Party or cheque no'), text)
      expect(screen.queryByText('Test Mart')).not.toBeInTheDocument()
    },
  )

  it('does not match an unpaid cheque by its face amount as a remaining balance', async () => {
    asAdmin(<Dashboard />)
    await screen.findAllByTestId('cheque-widget')
    await userEvent.type(screen.getByPlaceholderText('Party or cheque no'), 'Remaining NPR 125000')
    expect(screen.queryByText('Test Traders Pvt')).not.toBeInTheDocument()
  })

  it('applies active amount filters to remaining-balance search', async () => {
    await repo.recordReceipt({ chequeId: 'fake-2', amountPaisa: 1500000n, method: 'cash', receivedOn: todayKathmandu() })
    asAdmin(<Dashboard />)
    await screen.findAllByTestId('cheque-widget')
    await userEvent.click(screen.getByTestId('open-filters'))
    const popup = await screen.findByTestId('filters-popup')
    await userEvent.type(within(popup).getByLabelText('Minimum amount'), '50000')
    await userEvent.click(within(popup).getByRole('button', { name: /Show \d+ cheques?/ }))
    await userEvent.type(screen.getByPlaceholderText('Party or cheque no'), 'NPR 33,500')
    expect(screen.queryByText('Test Mart')).not.toBeInTheDocument()
    await userEvent.click(screen.getByTestId('open-filters'))
    const openPopup = await screen.findByTestId('filters-popup')
    await userEvent.click(within(openPopup).getByText('Clear all'))
    await userEvent.click(within(openPopup).getByRole('button', { name: /Show \d+ cheques?/ }))
    expect(screen.getByText('Test Mart')).toBeInTheDocument()
  })

  it('"Hide paid in full" also excludes paid search matches', async () => {
    await repo.recordReceipt({ chequeId: 'fake-5', amountPaisa: 1700000n, method: 'cash', receivedOn: todayKathmandu() })
    localStorage.clear()
    asAdmin(<Dashboard />)
    await screen.findAllByTestId('cheque-widget')
    await userEvent.click(screen.getByText('All'))
    await userEvent.click(screen.getByTestId('open-filters'))
    const hide = await screen.findByRole('switch', { name: 'Hide paid in full' })
    if (hide.getAttribute('aria-checked') !== 'true') await userEvent.click(hide)
    const table = () => screen.getByTestId('cheque-table')
    expect(within(table()).queryByText(/Test Hardware/)).not.toBeInTheDocument()
    await userEvent.type(screen.getByPlaceholderText('Party or cheque no'), 'Test Hardware')
    expect(within(table()).queryByText(/Test Hardware/)).not.toBeInTheDocument()
    await userEvent.click(hide)
    expect(within(table()).getByText(/Test Hardware/)).toBeInTheDocument()
    localStorage.clear()
  })
})

describe('Dashboard edit lock (T358)', () => {
  beforeEach(() => setRepo(makeFakeRepo()))

  async function twoCardsOneInEdit() {
    asAdmin(<Dashboard />)
    await screen.findAllByTestId('cheque-widget')
    await userEvent.click(screen.getAllByText('Bounced').find((e) => e.closest('.ant-segmented'))!)
    await waitFor(() => expect(screen.getAllByTestId('cheque-widget').length).toBeGreaterThan(1))
    const [a, b] = screen.getAllByTestId('cheque-widget')
    await userEvent.click(within(a).getByRole('button', { name: 'Edit' }))
    await waitFor(() => expect(within(a).getByTestId('card-face')).toHaveAttribute('data-editing', 'true'))
    return { a, b }
  }

  async function hold(el: HTMLElement) {
    const face = within(el).getByTestId('card-face')
    await userEvent.pointer([{ keys: '[MouseLeft>]', target: face }])
    await new Promise((r) => setTimeout(r, 600))
    await userEvent.pointer([{ keys: '[/MouseLeft]', target: face }])
  }

  it('dims and disables the other cards; hold on one opens no wheel', async () => {
    const { a, b } = await twoCardsOneInEdit()
    expect(b).toHaveAttribute('inert')
    expect(Number(b.style.opacity)).toBeLessThanOrEqual(0.5)
    expect(a).not.toHaveAttribute('inert')
    await hold(b)
    expect(screen.queryByTestId('status-wheel')).not.toBeInTheDocument()
    expect(within(b).getByTestId('card-face').style.transform).toBe('translateX(0px)')
  })

  it('after Done, hold works again on the other card', async () => {
    const { a, b } = await twoCardsOneInEdit()
    await userEvent.click(within(a).getByTestId('edit-done'))
    expect(b).not.toHaveAttribute('inert')
    await hold(b)
    expect(await screen.findByTestId('status-wheel')).toBeInTheDocument()
  })

  it('Escape ends the edit and New / filters are off meanwhile', async () => {
    const { a, b } = await twoCardsOneInEdit()
    expect(screen.getByRole('button', { name: 'New cheque' })).toBeDisabled()
    expect(screen.getByTestId('open-filters')).toBeDisabled()
    await userEvent.keyboard('{Escape}')
    expect(within(a).getByTestId('card-face')).not.toHaveAttribute('data-editing')
    expect(b).not.toHaveAttribute('inert')
    expect(screen.getByRole('button', { name: 'New cheque' })).toBeEnabled()
  })
})

describe('Mobile zoom (T359)', () => {
  beforeEach(() => setRepo(makeFakeRepo()))

  it('card faces allow pinch zoom', async () => {
    asAdmin(<Dashboard />)
    const faces = await screen.findAllByTestId('card-face')
    expect(faces[0].style.touchAction).toBe('pan-y pinch-zoom')
  })

  it('positive control: a single-pointer hold opens the wheel', async () => {
    asAdmin(<Dashboard />)
    const face = (await screen.findAllByTestId('card-face'))[0]
    await userEvent.pointer([{ keys: '[TouchA>]', target: face }])
    await new Promise((r) => setTimeout(r, 600))
    expect(await screen.findByTestId('status-wheel')).toBeInTheDocument()
  })

  it('a second pointer down cancels the hold: no wheel opens', async () => {
    asAdmin(<Dashboard />)
    const face = (await screen.findAllByTestId('card-face'))[0]
    await userEvent.pointer([
      { keys: '[TouchA>]', target: face },
      { keys: '[TouchB>]', target: face },
    ])
    await new Promise((r) => setTimeout(r, 600))
    expect(screen.queryByTestId('status-wheel')).not.toBeInTheDocument()
  })
})

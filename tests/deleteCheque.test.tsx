import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import Dashboard from '../src/features/Dashboard'
import { setRepo, type ChequeRepo } from '../src/data/chequeRepo'
import { AuthContext } from '../src/lib/auth'
import { makeFakeRepo } from './fakeRepo'

const as = (role: 'admin' | 'agent', ui: ReactElement) =>
  render(
    <AuthContext.Provider value={{ session: null, role, loading: false, signOut: async () => {} }}>{ui}</AuthContext.Provider>,
  )

describe('admin soft delete (owner 2026-12-02)', () => {
  let repo: ChequeRepo
  beforeEach(() => {
    repo = makeFakeRepo()
    setRepo(repo)
  })

  it('card view: admin sees Delete in the tray, confirms, the card goes', async () => {
    as('admin', <Dashboard />)
    await screen.findAllByTestId('cheque-widget')
    await userEvent.click(screen.getAllByText('Bounced').find((e) => e.closest('.ant-segmented'))!)
    const before = screen.getAllByTestId('cheque-widget').length
    await userEvent.click(within(screen.getAllByTestId('cheque-widget')[0]).getByText('Delete'))
    const dlg = await screen.findByRole('dialog')
    await userEvent.click(within(dlg).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(screen.getAllByTestId('cheque-widget').length).toBe(before - 1))
  })

  it('month view: admin gets a delete button per row, agent gets none', async () => {
    const { unmount } = as('admin', <Dashboard />)
    await screen.findAllByTestId('cheque-widget')
    await userEvent.click(screen.getByText(/^This month/))
    const table = await screen.findByTestId('cheque-table')
    expect(within(table).getAllByRole('button', { name: /^Delete / }).length).toBeGreaterThan(0)
    unmount()
    as('agent', <Dashboard />)
    await screen.findAllByTestId('cheque-widget')
    await userEvent.click(screen.getByText(/^This month/))
    expect(within(await screen.findByTestId('cheque-table')).queryAllByRole('button', { name: /^Delete / })).toHaveLength(0)
  })
})

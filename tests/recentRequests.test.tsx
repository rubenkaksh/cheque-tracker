import { render, screen, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import Dashboard from '../src/features/Dashboard'
import AgentsPage from '../src/features/AgentsPage'
import { setRepo } from '../src/data/chequeRepo'
import { AuthContext } from '../src/lib/auth'
import { makeFakeRepo } from './fakeRepo'

const admin = (ui: React.ReactElement) => render(
  <AuthContext.Provider value={{ session: null, role: 'admin', loading: false, signOut: async () => {} }}>{ui}</AuthContext.Provider>,
)

describe('recent client requests', () => {
  it('hides fully covered balances even when the stored status is stale, including during search', async () => {
    localStorage.clear()
    const repo = makeFakeRepo()
    const rows = await repo.listCheques()
    setRepo({ ...repo, listCheques: async () => rows.map((c, i) =>
      i === 0 ? { ...c, status: 'partial_cash', receivedPaisa: c.amountPaisa }
        : i === 1 ? { ...c, status: 'partial_cash', receivedPaisa: 100n } : c) })
    admin(<Dashboard />)
    await screen.findByText('Test Traders Pvt')
    await userEvent.click(screen.getByTestId('open-filters'))
    await userEvent.click(await screen.findByRole('switch', { name: 'Hide paid in full' }))
    await userEvent.click(screen.getByRole('button', { name: /Show .* cheque/ }))
    await userEvent.type(screen.getByLabelText('Search party, cheque number or remaining amount'), 'Test')
    expect(await screen.findByText('Test Mart')).toBeInTheDocument()
    expect(screen.queryByText('Test Traders Pvt')).toBeNull()
  })

  it('searches exact remaining paisa for partial payments and keeps ordinary text search', async () => {
    const repo = makeFakeRepo()
    const rows = await repo.listCheques()
    setRepo({ ...repo, listCheques: async () => rows.map((c, i) => i === 1 ? { ...c, status: 'partial_cash', receivedPaisa: 100025n } : c) })
    admin(<Dashboard />)
    const search = await screen.findByLabelText('Search party, cheque number or remaining amount')
    await userEvent.type(search, '47,499.75')
    expect(await screen.findByText('Test Mart')).toBeInTheDocument()
    await userEvent.clear(search)
    await userEvent.type(search, '100005')
    expect(await screen.findByText('Test Hardware')).toBeInTheDocument()
  })

  it('hides fully paid cheques on today, all and search, and keeps partials', async () => {
    localStorage.clear()
    const repo = makeFakeRepo()
    const rows = await repo.listCheques()
    setRepo({ ...repo, listCheques: async () => rows.map((c, i) => i === 0 ? { ...c, status: 'closed_full_cash' } : i === 1 ? { ...c, status: 'partial_cash', receivedPaisa: 100n } : c) })
    admin(<Dashboard />)
    await screen.findByText('Test Traders Pvt')
    await userEvent.click(screen.getByTestId('open-filters'))
    await userEvent.click(await screen.findByRole('switch', { name: 'Hide paid in full' }))
    await userEvent.click(screen.getByRole('button', { name: /Show .* cheque/ }))
    expect(screen.queryByText('Test Traders Pvt')).toBeNull()
    await userEvent.click(screen.getByText('All', { selector: '.ant-segmented-item-label span' }))
    expect(screen.queryByText('Test Traders Pvt')).toBeNull()
    expect(screen.getByText('Test Mart')).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Search party, cheque number or remaining amount'), 'Test Traders Pvt')
    expect(screen.queryByText('Test Traders Pvt')).toBeNull()
  })

  it('shows collections by collector, excludes reversals and overdue-only rows, and groups payments', async () => {
    const repo = makeFakeRepo()
    for (const name of ['A', 'B']) await repo.createAgent({ email: name+'@test.invalid', password: 'longenough-pw', fullName: 'Agent '+name })
    const rows = await repo.listCheques()
    const target = rows[0].id
    setRepo({ ...repo, listCollections: async () => [
      { id: '1', chequeId: target, amountPaisa: 10000n, collectorId: 'agent-2' },
      { id: '2', chequeId: target, amountPaisa: 20000n, collectorId: 'agent-2' },
      { id: '3', chequeId: rows[1].id, amountPaisa: 30000n, collectorId: 'agent-1' },
      { id: '4', chequeId: rows[1].id, amountPaisa: -30000n, reversesId: '3' },
    ] })
    admin(<AgentsPage />)
    const all = await screen.findByTestId('collected-all')
    expect(within(all).getByText('Test Traders Pvt')).toBeInTheDocument()
    expect(within(all).queryByText('Test Mart')).toBeNull()
    expect(screen.getByText('Collected today · NPR 300')).toBeInTheDocument()
    await userEvent.click(await screen.findByRole('button', { name: 'Expand agent list' }))
    await userEvent.click(screen.getByRole('tab', { name: /Agent B/ }))
    expect(await screen.findByTestId('collected-agent-2')).toHaveTextContent('Test Traders Pvt')
    await userEvent.click(screen.getByRole('button', { name: 'Collapse agent list' }))
    expect(screen.getByRole('tab', { name: /Agent B/ })).toHaveAttribute('aria-selected', 'true')
    await userEvent.click(screen.getByText('All', { selector: '.ant-segmented-item-label span' }))
    expect(await screen.findByTestId('all-agent-2')).toBeInTheDocument()
  })

  it('edits only the agent name and reports failed saves', async () => {
    const repo = makeFakeRepo()
    await repo.createAgent({ email: 'a@test.invalid', password: 'longenough-pw', fullName: 'Agent A' })
    const update = vi.spyOn(repo, 'updateAgent')
    setRepo(repo)
    admin(<AgentsPage />)
    await userEvent.click(await screen.findByRole('tab', { name: /Agent A/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Edit Agent A' }))
    const dialog = within(await screen.findByRole('dialog'))
    const name = dialog.getByLabelText('Agent name')
    await userEvent.clear(name)
    await userEvent.type(name, 'Agent Renamed')
    update.mockRejectedValueOnce(new Error('Save failed'))
    await userEvent.click(dialog.getByRole('button', { name: 'Save agent' }))
    expect(await dialog.findByRole('alert')).toHaveTextContent('Save failed')
    await userEvent.click(dialog.getByRole('button', { name: 'Save agent' }))
    await waitFor(async () => expect((await repo.listAgents())[0].name).toBe('Agent Renamed'))
    expect(update).toHaveBeenCalledWith('agent-1', 'Agent Renamed')
    await expect(makeFakeRepo('agent').updateAgent('agent-1', 'Nope')).rejects.toThrow('admin only')
  })
})

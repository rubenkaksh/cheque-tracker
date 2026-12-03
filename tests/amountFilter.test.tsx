import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import Dashboard from '../src/features/Dashboard'
import { setRepo } from '../src/data/chequeRepo'
import { AuthContext } from '../src/lib/auth'
import { makeFakeRepo } from './fakeRepo'

describe('dashboard filters popup with amount range (owner 2026-12-02)', () => {
  beforeEach(() => setRepo(makeFakeRepo()))

  it('min/max amount narrows the list; Clear all restores it', async () => {
    render(
      <AuthContext.Provider value={{ session: null, role: 'admin', loading: false, signOut: async () => {} }}>
        <Dashboard />
      </AuthContext.Provider>,
    )
    await screen.findAllByTestId('cheque-widget')
    await userEvent.click(screen.getByText('All'))
    const table = await screen.findByTestId('cheque-table')
    const all = Number(/(\d+) cheques?Total/.exec(table.textContent!)![1])
    await userEvent.click(screen.getByTestId('open-filters'))
    const pop = await screen.findByTestId('filters-popup')
    await userEvent.type(within(pop).getByLabelText('Minimum amount'), '99999999')
    expect(await screen.findByText(/Show 0 cheques/)).toBeTruthy()
    await userEvent.click(within(pop).getByText('Clear all'))
    expect(await screen.findByText(new RegExp(`Show ${all} cheque`))).toBeTruthy()
  })
})

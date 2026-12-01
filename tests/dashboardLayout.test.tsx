import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import Dashboard from '../src/features/Dashboard'
import { setRepo, type ChequeRepo } from '../src/data/chequeRepo'
import { AuthContext } from '../src/lib/auth'
import { makeFakeRepo } from './fakeRepo'

function as(role: 'admin' | 'agent', ui: ReactElement) {
  return render(
    <AuthContext.Provider value={{ session: null, role, loading: false, signOut: async () => {} }}>
      {ui}
    </AuthContext.Provider>,
  )
}

describe('dashboard list / grid layout', () => {
  let repo: ChequeRepo
  beforeEach(() => {
    localStorage.clear()
    repo = makeFakeRepo()
    setRepo(repo)
  })

  it('defaults to list layout', async () => {
    as('admin', <Dashboard />)
    await screen.findAllByTestId('cheque-widget')
    expect(screen.getByTestId('cheque-list')).toHaveAttribute('data-layout', 'list')
  })

  it('switches to grid and persists the choice across remounts', async () => {
    const first = as('admin', <Dashboard />)
    await screen.findAllByTestId('cheque-widget')
    await userEvent.click(screen.getByText('Grid'))
    const list = screen.getByTestId('cheque-list')
    expect(list).toHaveAttribute('data-layout', 'grid')
    expect(list.className).toContain('lg:grid-cols-2')
    first.unmount()

    as('admin', <Dashboard />)
    await screen.findAllByTestId('cheque-widget')
    expect(screen.getByTestId('cheque-list')).toHaveAttribute('data-layout', 'grid')
  })
})

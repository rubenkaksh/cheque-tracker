import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Dashboard from '../src/features/Dashboard'
import ImportPage from '../src/features/import/ImportPage'
import { setRepo } from '../src/data/chequeRepo'
import { AuthContext, type Role } from '../src/lib/auth'
import { makeFakeRepo } from './fakeRepo'
import fixtureDataUrl from './fixtures/fake-cheques.xlsx?inline'

const as = (role: Role, ui: React.ReactElement) =>
  render(
    <AuthContext.Provider value={{ session: null, role, loading: false, signOut: async () => {} }}>{ui}</AuthContext.Provider>,
  )

function fixtureFile(): File {
  const bin = atob(fixtureDataUrl.slice(fixtureDataUrl.indexOf(',') + 1))
  const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0))
  const f = new File([bytes], 'fake-cheques.xlsx', {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
  // jsdom's File may lack arrayBuffer()
  if (!f.arrayBuffer) Object.defineProperty(f, 'arrayBuffer', { value: async () => bytes.buffer })
  return f
}

describe('Excel import UI', () => {
  beforeEach(() => {
    localStorage.clear()
    setRepo(makeFakeRepo('admin'))
  })

  it('admin sees Import on the dashboard and the chosen file is handed over', async () => {
    const onImport = vi.fn()
    as('admin', <Dashboard onImport={onImport} />)
    const input = screen.getByLabelText('Import from Excel') as HTMLInputElement
    await userEvent.upload(input, fixtureFile())
    expect(onImport).toHaveBeenCalledTimes(1)
    expect(onImport.mock.calls[0][0].name).toBe('fake-cheques.xlsx')
  })

  it('agent does not see Import', () => {
    setRepo(makeFakeRepo('agent'))
    as('agent', <Dashboard onImport={() => {}} />)
    expect(screen.queryByTestId('import-excel')).toBeNull()
  })

  it('shows the preview groups with counts, and nothing is written before confirm', async () => {
    as('admin', <ImportPage file={fixtureFile()} onDone={() => {}} />)
    await screen.findByTestId('import-preview', {}, { timeout: 5000 })
    const count = (k: string) => within(screen.getByTestId(`group-${k}`)).getByText(/^\d+$/).textContent
    expect(count('new')).toBe('3')
    expect(count('match')).toBe('1')
    expect(count('dup')).toBe('1')
    expect(count('error')).toBe('2')
    expect(screen.getByTestId('import-unknowns')).toHaveTextContent('New Valley SACCOS')
    expect(screen.getByTestId('import-unknowns')).toHaveTextContent('Ghost Agent')
    expect(screen.getByTestId('import-confirm')).toHaveTextContent('Import 3')
  })

  it('confirm writes the rows and shows per-row results', async () => {
    as('admin', <ImportPage file={fixtureFile()} onDone={() => {}} />)
    await screen.findByTestId('import-preview', {}, { timeout: 5000 })
    await userEvent.click(screen.getByTestId('import-confirm'))
    await userEvent.click(await screen.findByRole('button', { name: 'Import' }))
    await screen.findByTestId('import-result', {}, { timeout: 5000 })
    await waitFor(() => expect(screen.getByTestId('import-result')).toHaveTextContent('3 added'))
    expect(screen.getByTestId('result-6')).toHaveTextContent('duplicate of row 5')
  })
})

import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import ImportPage from '../src/features/import/ImportPage'
import { listBanks, listParties, setRepo } from '../src/data/chequeRepo'
import { AuthContext } from '../src/lib/auth'
import { BANK_PALETTE } from '../src/lib/bankColors'
import { cellText } from '../src/features/import/cells'
import { detectHeaderRow } from '../src/features/import/mapping'
import { readWorkbook } from '../src/features/import/readWorkbook'
import { buildDirectoryPreview, classifySheet, parseBankColor, runDirectoryImport } from '../src/features/import/directory'
import { makeFakeRepo } from './fakeRepo'
// FAKE workbook: sheets "Parties" and "Banks", made-up names only.
import fixtureDataUrl from './fixtures/fake-directory.xlsx?inline'

function bytes(): Uint8Array<ArrayBuffer> {
  const bin = atob(fixtureDataUrl.slice(fixtureDataUrl.indexOf(',') + 1))
  return Uint8Array.from(bin, (ch) => ch.charCodeAt(0)) as Uint8Array<ArrayBuffer>
}

async function previews() {
  const sheets = await readWorkbook(bytes().buffer as ArrayBuffer, 'fake-directory.xlsx')
  const ctx = { parties: await listParties(), banks: await listBanks(true) }
  return sheets.map((s) => {
    const h = detectHeaderRow(s.rows.map((r) => r.cells))
    const headers = s.rows[h].cells.map((c) => cellText(c).trim())
    const kind = classifySheet(s.name, headers)
    if (kind === 'cheques') throw new Error(`sheet ${s.name} read as cheques`)
    return buildDirectoryPreview(kind, s.name, headers, s.rows.slice(h + 1), ctx)
  })
}

describe('Parties and Banks sheets (FAKE fixture)', () => {
  beforeEach(() => {
    localStorage.clear()
    setRepo(makeFakeRepo('admin'))
  })

  it('tells sheet kinds apart', () => {
    expect(classifySheet('Sheet1', ['Party', 'Bank', 'Amount', 'Maturity'])).toBe('cheques')
    expect(classifySheet('Sheet2', ['Name', 'Mobile', 'Address'])).toBe('parties')
    expect(classifySheet('Sheet3', ['Bank Name', 'Color'])).toBe('banks')
    expect(classifySheet('Banks', ['Name'])).toBe('banks')
    expect(classifySheet('Customers', ['Name'])).toBe('parties')
  })

  it('reads colours as names, hex, palette numbers; other hex moves to the nearest app colour', () => {
    expect(parseBankColor('blue')).toEqual({ ok: true, value: '#1f5f8b' })
    expect(parseBankColor('#1F5F8B')).toEqual({ ok: true, value: '#1f5f8b' })
    expect(parseBankColor(3)).toEqual({ ok: true, value: BANK_PALETTE[2] })
    const red = parseBankColor('#ff0000')
    expect(red.ok && BANK_PALETTE.includes(red.value as (typeof BANK_PALETTE)[number])).toBe(true)
    expect(red.ok && red.note).toMatch(/nearest/)
    expect(parseBankColor('sparkly').ok).toBe(false)
  })

  it('previews new, changed, same, repeated and unreadable rows; blank cells change nothing', async () => {
    const [parties, banks] = await previews()
    expect(parties.sheetKind).toBe('parties')
    expect(Object.fromEntries(parties.rows.map((r) => [r.line, r.kind]))).toEqual({ 2: 'update', 3: 'same', 4: 'new', 5: 'dup', 6: 'error' })
    expect(parties.rows[0].changes.map((c) => [c.field, c.to])).toEqual([
      ['phone', '9800000001'],
      ['address', 'Fake Tole, Testpur'],
    ])

    expect(banks.sheetKind).toBe('banks')
    expect(Object.fromEntries(banks.rows.map((r) => [r.line, r.kind]))).toEqual({ 2: 'update', 3: 'same', 4: 'new', 5: 'error' })
    expect(banks.rows[0].changes).toEqual([{ field: 'color', label: 'Colour', from: '#174d3c', to: '#1f5f8b' }])
    expect(banks.rows[2].values.kind).toBe('saccos')
  })

  it('writes through the repo; a second run finds nothing to change', async () => {
    const [parties, banks] = await previews()
    const pr = await runDirectoryImport(parties)
    expect(pr.map((r) => r.outcome)).toEqual(['updated', 'created'])
    const br = await runDirectoryImport(banks)
    expect(br.map((r) => r.outcome)).toEqual(['updated', 'created'])

    const ps = await listParties()
    expect(ps.find((p) => p.name === 'Test Traders Pvt')).toMatchObject({ phone: '9800000001', address: 'Fake Tole, Testpur' })
    expect(ps.find((p) => p.name === 'Fresh Party One')?.phone).toBe('9800000002')
    const bs = await listBanks(true)
    expect(bs.find((b) => b.name === 'Test Bank Himalaya')?.color).toBe('#1f5f8b')
    const fresh = bs.find((b) => b.name === 'Brand New SACCOS')
    expect(fresh?.kind).toBe('saccos')
    expect(BANK_PALETTE).toContain(fresh?.color)

    const [p2, b2] = await previews()
    expect(p2.counts.new + p2.counts.update).toBe(0)
    expect(b2.counts.new + b2.counts.update).toBe(0)
  })

  it('UI: a workbook with only Parties and Banks sheets shows both sections and updates on confirm', async () => {
    const f = new File([bytes() as Uint8Array<ArrayBuffer>], 'fake-directory.xlsx')
    if (!f.arrayBuffer) Object.defineProperty(f, 'arrayBuffer', { value: async () => bytes().buffer })
    render(
      <AuthContext.Provider value={{ session: null, role: 'admin', loading: false, signOut: async () => {} }}>
        <ImportPage file={f} onDone={() => {}} />
      </AuthContext.Provider>,
    )
    const parties = await screen.findByTestId('dir-parties', {}, { timeout: 5000 })
    expect(within(parties).getByTestId('dir-parties-update')).toHaveTextContent('Changed 1')
    expect(within(screen.getByTestId('dir-banks')).getByTestId('dir-banks-error')).toHaveTextContent("Can't read 1")
    expect(screen.getByTestId('dir-banks')).toHaveTextContent('not a colour name')

    await userEvent.click(screen.getByTestId('dir-banks-confirm'))
    await userEvent.click(await screen.findByRole('button', { name: 'Update' }))
    await waitFor(() => expect(screen.getByTestId('dir-banks-result')).toHaveTextContent('1 added, 1 updated, 0 failed'))
    expect((await listBanks(true)).find((b) => b.name === 'Test Bank Himalaya')?.color).toBe('#1f5f8b')
  })
})

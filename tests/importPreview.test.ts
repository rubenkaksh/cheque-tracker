import { beforeEach, describe, expect, it } from 'vitest'
import { listAgents, listBanks, listCheques, listParties, setRepo } from '../src/data/chequeRepo'
import { readWorkbook, type SheetData } from '../src/features/import/readWorkbook'
import { detectHeaderRow, initialMapping, missingRequired } from '../src/features/import/mapping'
import { buildPreview, type PreviewContext } from '../src/features/import/preview'
import { runImport, type Decision } from '../src/features/import/runImport'
import { addMonthsIso, cellText } from '../src/features/import/cells'
import { bsToAd, todayKathmandu } from '../src/lib/bsdate'
import { makeFakeRepo } from './fakeRepo'
// Vite inlines the fixture as a base64 data URL: no Node APIs needed in a DOM-typed project.
import fixtureDataUrl from './fixtures/fake-cheques.xlsx?inline'

async function fixture(): Promise<SheetData[]> {
  const bin = atob(fixtureDataUrl.slice(fixtureDataUrl.indexOf(',') + 1))
  const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0))
  return readWorkbook(bytes.buffer, 'fake-cheques.xlsx')
}

async function ctx(): Promise<PreviewContext> {
  return { cheques: await listCheques(), banks: await listBanks(true), parties: await listParties(), agents: await listAgents(), today: todayKathmandu() }
}

async function previewOf(sheet: SheetData, c?: PreviewContext) {
  const h = detectHeaderRow(sheet.rows.map((r) => r.cells))
  const headers = sheet.rows[h].cells.map(cellText)
  const { mapping } = initialMapping(headers)
  return buildPreview(sheet.rows.slice(h + 1), mapping, c ?? (await ctx()))
}

describe('Excel import preview (FAKE fixture)', () => {
  beforeEach(() => {
    localStorage.clear()
    setRepo(makeFakeRepo('admin'))
  })

  it('reads the fixture: sheets, row numbers, date cells', async () => {
    const sheets = await fixture()
    expect(sheets.map((s) => s.name)).toEqual(['Cheques', 'Empty'])
    expect(sheets[1].rows).toEqual([])
    const row5 = sheets[0].rows.find((r) => r.line === 5)!
    expect(row5.cells[6]).toEqual({ y: 2083, m: 9, d: 1 })
  })

  it('sorts rows into new, match, duplicate and unreadable, with totals from the rows', async () => {
    const [sheet] = await fixture()
    const p = await previewOf(sheet)
    const kinds = Object.fromEntries(p.rows.map((r) => [r.line, r.kind]))
    expect(kinds).toEqual({ 3: 'match', 4: 'new', 5: 'new', 6: 'dup', 7: 'error', 8: 'error', 9: 'new' })

    const match = p.rows.find((r) => r.line === 3)!
    expect(match.existing?.id).toBe('fake-1')
    expect(match.changes.map((c) => c.field)).toEqual(['receivedDate', 'maturityDate'].filter((f) => match.changes.some((c) => c.field === f)))
    expect(match.changes.some((c) => c.field === 'maturityDate')).toBe(true)

    const r4 = p.rows.find((r) => r.line === 4)!.data!
    expect(r4.bank).toBe('Test Bank Everest')
    expect(r4.chequeNo).toBe('000123456')
    expect(r4.amountPaisa).toBe(4850000n)
    expect(r4.receivedDate).toBe('2026-11-20')
    expect(r4.maturityDate).toBe(bsToAd(2083, 9, 15))

    expect(p.rows.find((r) => r.line === 6)!.dupOf).toBe(5)
    expect(p.rows.find((r) => r.line === 7)!.reasons).toEqual(expect.arrayContaining(['party is empty', 'amount "abc" is not a number']))
    expect(p.rows.find((r) => r.line === 8)!.reasons.join()).toMatch(/Ghost Agent/)
    expect(p.rows.find((r) => r.line === 9)!.data!.amountPaisa).toBe(1250000n)

    expect(p.totals.new).toEqual({ count: 3, paisa: 4850000n + 2200000n + 1250000n })
    expect(p.totals.match.count).toBe(1)
    expect(p.totals.dup).toEqual({ count: 1, paisa: 2200000n })
    expect(p.totals.error.count).toBe(2)
    expect(p.unknownBanks.map((u) => u.name)).toEqual(['New Valley SACCOS'])
    expect(p.unknownAgents.map((u) => u.name)).toEqual(['Ghost Agent'])
    expect(p.calendars.maturityDate.BS).toBeGreaterThan(0)
    expect(p.calendars.receivedDate.AD).toBe(1)
  })

  it('a bank the admin will not create makes its rows unreadable', async () => {
    const [sheet] = await fixture()
    const h = detectHeaderRow(sheet.rows.map((r) => r.cells))
    const { mapping } = initialMapping(sheet.rows[h].cells.map(cellText))
    const p = buildPreview(sheet.rows.slice(h + 1), mapping, await ctx(), { skipBanks: new Set(['new valley saccos']) })
    expect(p.rows.find((r) => r.line === 5)!.kind).toBe('error')
    expect(p.unknownBanks.map((u) => u.name)).toEqual(['New Valley SACCOS'])
  })

  it('imports, then re-importing the same file creates zero duplicates', async () => {
    const [sheet] = await fixture()
    const p = await previewOf(sheet)
    const decisions = new Map<number, Decision>([[3, 'update']])
    const before = (await listCheques()).length
    const s = await runImport(p, decisions)
    expect(s.counts).toEqual({ created: 3, updated: 1, skipped: 3, failed: 0 })
    expect(s.banksCreated).toEqual(['New Valley SACCOS'])
    expect((await listCheques()).length).toBe(before + 3)

    const again = await previewOf(sheet)
    expect(again.totals.new.count).toBe(0)
    expect(again.totals.match.count).toBe(4)
    expect(again.totals.changed.count).toBe(0)
    const s2 = await runImport(again, new Map())
    expect(s2.counts.created).toBe(0)
    expect((await listCheques()).length).toBe(before + 3)
  })

  it("a sheet like the owner's: no cheque number, no agent, new party and bank", async () => {
    const today = todayKathmandu()
    const mat = addMonthsIso(today, 1)
    const rows = [
      { line: 1, cells: ['Party', 'Bank', 'Amount', 'Maturity Date', 'Remarks'] },
      { line: 2, cells: ['Fresh Party One', 'Brand New Bank', 50000, mat, null] },
      { line: 3, cells: ['Test Traders Pvt', 'Test Bank Himalaya', 75000, mat, 'by hand'] },
      { line: 4, cells: ['Fresh Party One', 'Brand New Bank Ltd', 50000, mat, null] },
    ]
    const headers = rows[0].cells.map((c) => cellText(c))
    const { mapping } = initialMapping(headers)
    expect(mapping.chequeNo).toBeUndefined()
    expect(missingRequired(mapping)).toEqual([])

    const p = buildPreview(rows.slice(1), mapping, await ctx())
    expect(p.rows.map((r) => r.kind)).toEqual(['new', 'new', 'dup'])
    const nos = p.rows.map((r) => r.data!.chequeNo)
    expect(nos[0]).toMatch(/^dummy-[0-9a-z]{6}$/)
    expect(nos[1]).not.toBe(nos[0])
    expect(p.rows[0].data!.placeholderNo).toBe(true)
    expect(p.rows[0].data!.status).toBe('in_office')
    expect(p.unknownBanks.map((u) => u.name)).toEqual(['Brand New Bank'])
    expect(p.unknownParties.map((u) => u.name)).toEqual(['Fresh Party One'])

    const s = await runImport(p, new Map())
    expect(s.counts).toEqual({ created: 2, updated: 0, skipped: 1, failed: 0 })
    expect(s.banksCreated).toEqual(['Brand New Bank'])
    expect((await listCheques()).some((c) => c.chequeNoNorm === nos[0].replace('-', '').toUpperCase())).toBe(true)

    const again = buildPreview(rows.slice(1), mapping, await ctx())
    expect(again.totals.new.count).toBe(0)
    expect(again.totals.match.count).toBe(2)
    expect((await runImport(again, new Map())).counts.created).toBe(0)
  })

  it('without a cheque number, a cheque already entered by hand (real number) is matched, not added', async () => {
    const existing = (await listCheques()).find((c) => c.status !== 'replaced')!
    const rows = [
      { line: 1, cells: ['Party', 'Bank', 'Amount', 'Maturity Date'] },
      { line: 2, cells: [existing.party, existing.bank, Number(existing.amountPaisa) / 100, existing.maturityDate] },
    ]
    const { mapping } = initialMapping(rows[0].cells.map((c) => cellText(c)))
    const p = buildPreview(rows.slice(1), mapping, await ctx())
    expect(p.rows[0].kind).toBe('match')
    expect(p.rows[0].existing?.id).toBe(existing.id)
  })
})

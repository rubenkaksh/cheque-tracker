import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import SharePanel from '../src/features/bulk/SharePanel'
import { buildSharePages, fitText, PER_PAGE } from '../src/features/bulk/shareImage'
import type { Cheque } from '../src/data/chequeRepo'

const mk = (n: number, maturityDate: string, agent?: string) =>
  ({ id: `c${n}`, party: `Party ${n}`, bank: 'Test Bank', chequeNoNorm: `${1000 + n}`, amountPaisa: 10000n, maturityDate, agent }) as Cheque

describe('share image layout', () => {
  it('groups by maturity date ascending and numbers through', () => {
    const [page] = buildSharePages([mk(1, '2026-12-07'), mk(2, '2026-12-05', 'Agent X'), mk(3, '2026-12-07')])
    expect(page.groups.map((g) => g.date)).toEqual(['2026-12-05', '2026-12-07'])
    expect(page.groups.flatMap((g) => g.rows.map((r) => [r.sn, r.party]))).toEqual([[1, 'Party 2'], [2, 'Party 1'], [3, 'Party 3']])
    expect(page.groups[0].rows[0]).toMatchObject({ amount: 'NPR 100', bank: 'Test Bank', rest: '1002 · Agent X' })
    expect(page.groups[1].rows[0].rest).toBe('1001')
  })

  it('pages at 30 with the grand total on every page', () => {
    const pages = buildSharePages(Array.from({ length: PER_PAGE * 2 + 1 }, (_, i) => mk(i, '2026-12-05')))
    expect(pages.map((p) => [p.page, p.pages, p.groups.flatMap((g) => g.rows).length])).toEqual([[1, 3, 30], [2, 3, 30], [3, 3, 1]])
    expect(pages[2].groups[0].rows[0].sn).toBe(61)
    for (const p of pages) expect(p.footer).toBe('61 cheques · Total NPR 6,100')
    expect(buildSharePages([])).toEqual([])
  })

  it('fitText cuts with an ellipsis within the width', () => {
    const measure = (s: string) => s.length * 10
    expect(fitText('short', 100, measure)).toBe('short')
    const cut = fitText('A very long party name', 100, measure)
    expect(cut.endsWith('…')).toBe(true)
    expect(measure(cut)).toBeLessThanOrEqual(100)
  })
})

describe('SharePanel', () => {
  const cheques = [mk(1, '2026-12-05')]

  function mockCanvas() {
    const ctx = { measureText: (s: string) => ({ width: s.length * 10 }), fillRect: () => {}, fillText: () => {} }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(new Blob(['x'], { type: 'image/png' })))
    URL.createObjectURL = vi.fn(() => 'blob:test')
    URL.revokeObjectURL = vi.fn()
  }

  afterEach(() => {
    vi.restoreAllMocks()
    Reflect.deleteProperty(navigator, 'share')
    Reflect.deleteProperty(navigator, 'canShare')
  })

  it('shows the error state when there is no canvas', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    render(<SharePanel cheques={cheques} />)
    expect(await screen.findByTestId('share-error')).toHaveTextContent('This browser cannot draw the image')
  })

  it('without file sharing: preview, disabled Share and the note', async () => {
    mockCanvas()
    render(<SharePanel cheques={cheques} />)
    expect(await screen.findByRole('img', { name: 'Cheques image 1 of 1' })).toHaveAttribute('src', 'blob:test')
    expect(screen.getByRole('button', { name: /Share to WhatsApp/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: /Download image/ })).toBeEnabled()
    expect(screen.getByText('This browser cannot share images directly. Download it and attach it in WhatsApp.')).toBeInTheDocument()
  })

  it('shares the drawn files on tap; closing the sheet is silent', async () => {
    mockCanvas()
    const share = vi.fn().mockRejectedValue(Object.assign(new Error('closed'), { name: 'AbortError' }))
    Object.assign(navigator, { share, canShare: () => true })
    render(<SharePanel cheques={cheques} />)
    const button = await screen.findByRole('button', { name: /Share to WhatsApp/ })
    await userEvent.click(button)
    expect(share).toHaveBeenCalledTimes(1)
    expect(share.mock.calls[0][0].files[0].type).toBe('image/png')
    expect(screen.queryByText('closed')).toBeNull()
  })
})

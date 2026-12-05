/** The picture of the selected cheques that is shared to WhatsApp: pure layout, then Canvas 2D drawing. */

import type { Cheque } from '../../data/chequeRepo'
import { formatAdAsBs } from '../../lib/bsdate'
import { formatNpr } from '../../lib/money'
import { countCheques, totalPaisa } from './bulkActions'

export const PER_PAGE = 30

export interface ShareRow {
  sn: number
  party: string
  amount: string
  bank: string
  /** Cheque number, then the agent if any. */
  rest: string
}

export interface ShareGroup {
  /** Maturity date, AD ISO. */
  date: string
  label: string
  rows: ShareRow[]
}

export interface SharePage {
  page: number
  pages: number
  groups: ShareGroup[]
  /** Count and total of every page together. */
  footer: string
}

/** Grouped by maturity date ascending, numbered through, at most PER_PAGE cheques per image. */
export function buildSharePages(cheques: Cheque[]): SharePage[] {
  const sorted = [...cheques].sort((a, b) => a.maturityDate.localeCompare(b.maturityDate))
  const pages = Math.ceil(sorted.length / PER_PAGE)
  const footer = `${countCheques(sorted.length)} · Total ${formatNpr(Number(totalPaisa(sorted)))}`
  return Array.from({ length: pages }, (_, p) => {
    const groups: ShareGroup[] = []
    sorted.slice(p * PER_PAGE, (p + 1) * PER_PAGE).forEach((c, i) => {
      let group = groups[groups.length - 1]
      if (group?.date !== c.maturityDate) {
        group = { date: c.maturityDate, label: formatAdAsBs(c.maturityDate), rows: [] }
        groups.push(group)
      }
      group.rows.push({
        sn: p * PER_PAGE + i + 1,
        party: c.party,
        amount: formatNpr(Number(c.amountPaisa)),
        bank: c.bank,
        rest: [c.chequeNoNorm, c.agent].filter(Boolean).join(' · '),
      })
    })
    return { page: p + 1, pages, groups, footer }
  })
}

/** Text cut to a width with an ellipsis; never splits a Devanagari syllable's marks. */
export function fitText(text: string, maxWidth: number, measure: (s: string) => number): string {
  if (measure(text) <= maxWidth) return text
  const parts = Array.from(new Intl.Segmenter().segment(text), (s) => s.segment)
  while (parts.length > 0 && measure(`${parts.join('').trimEnd()}…`) > maxWidth) parts.pop()
  return `${parts.join('').trimEnd()}…`
}

const WIDTH = 1080
const PAD = 48
const HEADER = 180
const GROUP = 72
const ROW = 108
const FOOTER = 128
const SN_WIDTH = 72

const SANS = "'DM Sans', 'Noto Sans Devanagari', system-ui, sans-serif"
const MONO = "'DM Mono', ui-monospace, monospace"

export function pageHeight(page: SharePage): number {
  return HEADER + page.groups.reduce((h, g) => h + GROUP + g.rows.length * ROW, 0) + FOOTER
}

export function drawPage(ctx: CanvasRenderingContext2D, page: SharePage, today: string): void {
  const height = pageHeight(page)
  const right = WIDTH - PAD
  const measure = (s: string) => ctx.measureText(s).width
  const text = (s: string, x: number, y: number, font: string, color = '#16211d', align: CanvasTextAlign = 'left') => {
    ctx.font = font
    ctx.fillStyle = color
    ctx.textAlign = align
    ctx.fillText(s, x, y)
  }
  const line = (y: number, color: string) => {
    ctx.fillStyle = color
    ctx.fillRect(PAD, y, WIDTH - 2 * PAD, 2)
  }

  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, WIDTH, height)
  ctx.textBaseline = 'alphabetic'
  text('Cheques', PAD, 92, `700 56px ${SANS}`)
  text(formatAdAsBs(today), PAD, 142, `400 32px ${SANS}`, '#5c6a64')
  if (page.pages > 1) text(`page ${page.page}/${page.pages}`, right, 142, `400 32px ${SANS}`, '#5c6a64', 'right')
  line(HEADER - 16, '#174d3c')

  let y = HEADER
  for (const group of page.groups) {
    text(`Matures ${group.label}`, PAD, y + 48, `600 32px ${SANS}`, '#174d3c')
    y += GROUP
    for (const row of group.rows) {
      text(String(row.sn), PAD, y + 40, `400 28px ${MONO}`, '#5c6a64')
      ctx.font = `500 34px ${MONO}`
      const amountWidth = measure(row.amount)
      text(row.amount, right, y + 40, `500 34px ${MONO}`, '#16211d', 'right')
      const x = PAD + SN_WIDTH
      ctx.font = `700 34px ${SANS}`
      text(fitText(row.party, right - x - amountWidth - 32, measure), x, y + 40, `700 34px ${SANS}`)
      // the bank gives way first, so the cheque number stays readable
      ctx.font = `400 28px ${SANS}`
      const rest = ` · ${row.rest}`
      const detail = `${fitText(row.bank, Math.max(160, right - x - measure(rest)), measure)}${rest}`
      text(fitText(detail, right - x, measure), x, y + 82, `400 28px ${SANS}`, '#5c6a64')
      line(y + ROW - 6, '#e6e3d8')
      y += ROW
    }
  }
  line(y + 20, '#174d3c')
  text(page.footer, right, y + 82, `700 36px ${SANS}`, '#16211d', 'right')
}

async function loadFonts(): Promise<void> {
  const fonts = typeof document !== 'undefined' ? document.fonts : undefined
  if (!fonts) return
  await Promise.allSettled([`400 28px 'DM Sans'`, `700 34px 'DM Sans'`, `500 34px 'DM Mono'`].map((f) => fonts.load(f)))
  await fonts.ready
}

/** One PNG file per page. Throws when the browser cannot draw. */
export async function renderShareImages(cheques: Cheque[], today: string): Promise<File[]> {
  await loadFonts()
  const files: File[] = []
  for (const page of buildSharePages(cheques)) {
    const canvas = document.createElement('canvas')
    canvas.width = WIDTH
    canvas.height = pageHeight(page)
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('This browser cannot draw the image')
    drawPage(ctx, page, today)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (!blob) throw new Error('Could not create the image')
    const suffix = page.pages > 1 ? `-${page.page}` : ''
    files.push(new File([blob], `cheques-${today}${suffix}.png`, { type: 'image/png' }))
  }
  return files
}

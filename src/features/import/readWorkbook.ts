/**
 * Reads a spreadsheet in the browser. The parser (SheetJS) is loaded on demand, so it never
 * weighs on the dashboard bundle, and the file never leaves the device.
 */

import type { Cell } from './cells'

export interface SheetRow {
  /** 1-based row number as Excel shows it. */
  line: number
  cells: Cell[]
}

export interface SheetData {
  name: string
  rows: SheetRow[]
}

export const ACCEPT = '.xlsx,.xls,.csv'

/** Parse every sheet of the workbook. Empty rows are dropped; row numbers are kept. */
export async function readWorkbook(data: ArrayBuffer, fileName = ''): Promise<SheetData[]> {
  const XLSX = await import('xlsx')
  const isCsv = /\.csv$/i.test(fileName)
  // CSV: keep text as typed (raw), so "15/08/2083" reaches our own BS/AD date reader.
  const wb = XLSX.read(new Uint8Array(data), { type: 'array', raw: isCsv, cellDates: false, cellNF: true, dense: false })
  return wb.SheetNames.map((name) => {
    const ws = wb.Sheets[name]
    const rows: SheetRow[] = []
    const ref = ws?.['!ref']
    if (!ws || !ref) return { name, rows }
    const range = XLSX.utils.decode_range(ref)
    for (let r = range.s.r; r <= range.e.r; r++) {
      const cells: Cell[] = []
      let any = false
      for (let c = range.s.c; c <= range.e.c; c++) {
        const cell = ws[XLSX.utils.encode_cell({ r, c })] as
          | { t: string; v?: unknown; w?: string; z?: string | number }
          | undefined
        let v: Cell = null
        if (cell) {
          if (cell.t === 'n' && typeof cell.v === 'number') {
            const fmt = typeof cell.z === 'string' ? cell.z : undefined
            if (fmt && XLSX.SSF.is_date(fmt)) {
              const p = XLSX.SSF.parse_date_code(cell.v)
              v = { y: p.y, m: p.m, d: p.d }
            } else if (cell.w && /^0\d+$/.test(cell.w)) {
              v = cell.w // a zero-padded number format: keep the leading zeros of a cheque number
            } else {
              v = cell.v
            }
          } else if (cell.t === 'd' && cell.v instanceof Date) {
            const d = cell.v
            v = { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate() }
          } else if (cell.t === 's') {
            v = String(cell.v ?? '')
          } else if (cell.t === 'b') {
            v = Boolean(cell.v)
          }
        }
        if (v !== null && !(typeof v === 'string' && v.trim() === '')) any = true
        cells.push(v)
      }
      if (any) rows.push({ line: r + 1, cells })
    }
    return { name, rows }
  })
}

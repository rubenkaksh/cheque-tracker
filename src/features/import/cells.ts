/**
 * Cell parsers for the Excel import. Pure functions, no React, no parser library.
 * A cell is what readWorkbook hands over: text, a number, a boolean, an Excel date, or empty.
 */

import { adToBs, bsToAd } from '../../lib/bsdate'
import { toPaisa } from '../../lib/money'
import { normaliseName } from '../../data/chequeRepo'
import type { ChequeStatus } from '../../data/transitions'

/** A date cell as Excel stores it (calendar fields only, no time zone). */
export interface ExcelDate {
  y: number
  m: number
  d: number
}

export type Cell = string | number | boolean | ExcelDate | null

export function isExcelDate(c: Cell): c is ExcelDate {
  return typeof c === 'object' && c !== null && 'y' in c
}

export function isBlank(c: Cell): boolean {
  return c === null || (typeof c === 'string' && c.trim() === '')
}

/** Plain text of a cell for display and name matching. */
export function cellText(c: Cell): string {
  if (c === null) return ''
  if (isExcelDate(c)) return `${c.y}-${String(c.m).padStart(2, '0')}-${String(c.d).padStart(2, '0')}`
  return String(c).trim()
}

const NEPALI_DIGITS = '०१२३४५६७८९'

/** Devanagari digits to ASCII (owners sometimes type amounts and dates in Nepali). */
export function asciiDigits(s: string): string {
  return s.replace(/[०-९]/g, (ch) => String(NEPALI_DIGITS.indexOf(ch)))
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; reason: string }

// ---------- amounts ----------

/** Rupees in a cell to integer paisa. Accepts numbers, "1,25,000", "Rs. 1,25,000/-", Nepali digits. */
export function parseAmount(c: Cell): Parsed<bigint> {
  if (isBlank(c)) return { ok: false, reason: 'amount is empty' }
  if (typeof c === 'number') {
    if (!Number.isFinite(c) || c <= 0) return { ok: false, reason: `amount ${c} must be more than 0` }
    const paisa = Math.round(c * 100)
    if (!Number.isSafeInteger(paisa)) return { ok: false, reason: 'amount is too large' }
    return { ok: true, value: BigInt(paisa) }
  }
  if (typeof c !== 'string') return { ok: false, reason: `amount "${cellText(c)}" is not a number` }
  const cleaned = asciiDigits(c)
    .replace(/(npr|nrs|rs)\.?/gi, '')
    .replace(/रु\.?/g, '')
    .replace(/\/-\s*$/, '')
    .replace(/\s+/g, '')
  try {
    const paisa = toPaisa(cleaned)
    if (paisa <= 0) return { ok: false, reason: 'amount must be more than 0' }
    return { ok: true, value: BigInt(paisa) }
  } catch {
    return { ok: false, reason: `amount "${c.trim()}" is not a number` }
  }
}

// ---------- cheque numbers ----------

/** Same normalisation as create_cheque: uppercase, no spaces or dashes. */
export function normaliseChequeNo(s: string): string {
  return asciiDigits(s).toUpperCase().replace(/[\s-]/g, '')
}

/** Match key: the normalised number without leading zeros (Excel drops them from numeric cells). */
export function chequeKey(norm: string): string {
  return norm.replace(/^0+(?=.)/, '')
}

export function parseChequeNo(c: Cell): Parsed<{ raw: string; norm: string }> {
  if (isBlank(c)) return { ok: false, reason: 'cheque number is empty' }
  const raw = typeof c === 'number' ? (Number.isInteger(c) ? c.toFixed(0) : String(c)) : cellText(c)
  const norm = normaliseChequeNo(raw)
  if (!/^[A-Z0-9]{4,20}$/.test(norm)) {
    return { ok: false, reason: `cheque number "${raw}" must be 4-20 letters or digits` }
  }
  return { ok: true, value: { raw, norm } }
}

// ---------- banks ----------

/** Loose bank key: "Nabil Bank Ltd." and "nabil bank limited" match. */
export function bankKey(name: string): string {
  return normaliseName(name.replace(/[.,]/g, ' '))
    .replace(/\b(ltd|limited|pvt|private)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Guess the kind of a new bank from its name. */
export function guessBankKind(name: string): 'bank' | 'saccos' {
  return /saccos|sahakari|co-?op|cooperative|bachat|sanstha/i.test(name) ? 'saccos' : 'bank'
}

// ---------- dates ----------

export type Calendar = 'BS' | 'AD'

export interface ParsedDate {
  /** Stored value: AD ISO date. */
  ad: string
  /** Which calendar the cell was read as. */
  cal: Calendar
}

/** BS years are 2060+ for any cheque this app will see; AD years are below that. */
const BS_FROM_YEAR = 2060

const BS_MONTH_ALIASES: Record<string, number> = {
  baisakh: 1, baishakh: 1, vaisakh: 1, baishak: 1,
  jestha: 2, jeth: 2, jeshtha: 2,
  asar: 3, ashad: 3, asadh: 3, ashar: 3,
  shrawan: 4, saun: 4, sawan: 4, srawan: 4,
  bhadra: 5, bhadau: 5,
  aswin: 6, asoj: 6, ashwin: 6, ashoj: 6,
  kartik: 7, kattik: 7,
  mangsir: 8, mansir: 8, marga: 8,
  poush: 9, push: 9, paush: 9, pus: 9,
  magh: 10,
  falgun: 11, fagun: 11, phalgun: 11,
  chaitra: 12, chait: 12,
}

const AD_MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function fullYear(y: number): number {
  if (y >= 100) return y
  // Two-digit years: 60-99 read as BS 2060-2099, 00-59 as AD 2000-2059.
  return 2000 + y
}

function fromYmd(y: number, m: number, d: number, forced?: Calendar): Parsed<ParsedDate> {
  const year = fullYear(y)
  const cal: Calendar = forced ?? (year >= BS_FROM_YEAR ? 'BS' : 'AD')
  try {
    if (cal === 'BS') return { ok: true, value: { ad: bsToAd(year, m, d), cal } }
    const ad = `${year}-${pad2(m)}-${pad2(d)}`
    adToBs(ad) // throws on a non-existent date or one outside BS 2000-2090
    return { ok: true, value: { ad, cal } }
  } catch {
    return { ok: false, reason: `${year}-${pad2(m)}-${pad2(d)} is not a real ${cal} date` }
  }
}

/** Excel serial day number (1900 system) to calendar fields. */
function fromSerial(n: number): ExcelDate {
  const t = new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 86400000)
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() }
}

/**
 * A date cell to an AD ISO date, reading BS or AD from the year:
 * 2060 and later is BS (a BS date typed into Excel becomes an Excel date in year 2083),
 * earlier is AD. Day-first for d/m/y text, as written in Nepal.
 */
export function parseDate(c: Cell): Parsed<ParsedDate> {
  if (isBlank(c)) return { ok: false, reason: 'date is empty' }
  if (isExcelDate(c)) return fromYmd(c.y, c.m, c.d)
  if (typeof c === 'number') {
    if (Number.isInteger(c) && c >= 20000000 && c <= 20991231) {
      return fromYmd(Math.floor(c / 10000), Math.floor(c / 100) % 100, c % 100)
    }
    if (c > 20000 && c < 80000) {
      const e = fromSerial(c)
      return fromYmd(e.y, e.m, e.d)
    }
    return { ok: false, reason: `"${c}" is not a date` }
  }
  if (typeof c !== 'string') return { ok: false, reason: `"${cellText(c)}" is not a date` }

  const s = asciiDigits(c).trim().replace(/[T\s]+\d{1,2}:\d{2}(:\d{2})?.*$/, '').replace(/\s*(BS|AD|B\.S\.|A\.D\.)$/i, '')
  const forced: Calendar | undefined = /\bB\.?S\.?$/i.test(c.trim()) ? 'BS' : /\bA\.?D\.?$/i.test(c.trim()) ? 'AD' : undefined
  let m: RegExpExecArray | null
  if ((m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s))) {
    return fromYmd(+m[1], +m[2], +m[3], forced)
  }
  if ((m = /^(\d{8})$/.exec(s))) {
    return fromYmd(+s.slice(0, 4), +s.slice(4, 6), +s.slice(6, 8), forced)
  }
  if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/.exec(s))) {
    let day = +m[1]
    let month = +m[2]
    if (month > 12 && day <= 12) [day, month] = [month, day] // m/d/y written the US way
    return fromYmd(+m[3], month, day, forced)
  }
  // "15 Mangsir 2083", "Mangsir 15, 2083", "15-Nov-2026"
  if ((m = /^(\d{1,2})[\s-]+([A-Za-z]+)[\s,-]+(\d{2,4})$/.exec(s)) || (m = /^([A-Za-z]+)[\s-]+(\d{1,2}),?[\s-]+(\d{2,4})$/.exec(s))) {
    const [day, word] = /^\d/.test(m[1]) ? [+m[1], m[2]] : [+m[2], m[1]]
    const key = word.toLowerCase()
    const year = fullYear(+m[3])
    if (BS_MONTH_ALIASES[key] !== undefined) return fromYmd(year, BS_MONTH_ALIASES[key], day, 'BS')
    const adMonth = AD_MONTHS.indexOf(key.slice(0, 3))
    if (adMonth >= 0) return fromYmd(year, adMonth + 1, day, year >= BS_FROM_YEAR ? 'BS' : 'AD')
  }
  return { ok: false, reason: `"${c.trim()}" is not a date (use 2083-08-15 or 15/08/2083)` }
}

/** ISO date plus whole months (end of month clamps, like Postgres date + interval). */
export function addMonthsIso(iso: string, months: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  const first = new Date(Date.UTC(y, m - 1 + months, 1))
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate()
  first.setUTCDate(Math.min(d, last))
  return first.toISOString().slice(0, 10)
}

// ---------- status ----------

const STATUS_WORDS: Record<string, ChequeStatus> = {
  withagent: 'with_agent', agent: 'with_agent', withagents: 'with_agent',
  paidatoffice: 'paid_at_office', paid: 'paid_at_office',
  inoffice: 'in_office', office: 'in_office', received: 'in_office', new: 'in_office', pending: 'in_office',
  pdc: 'in_office', pdchold: 'in_office', hold: 'in_office', onhold: 'in_office', onholdpdc: 'in_office', postdated: 'in_office',
  deposited: 'deposited', deposit: 'deposited',
  cleared: 'closed_full_cash', clear: 'closed_full_cash', clearance: 'closed_full_cash', encashed: 'closed_full_cash',
  bounced: 'bounced', bounce: 'bounced', returned: 'bounced', dishonoured: 'bounced', dishonored: 'bounced',
  enquiry: 'enquiry', inquiry: 'enquiry',
  stale: 'in_office', expired: 'in_office',
  closedfullcash: 'closed_full_cash', fullcash: 'closed_full_cash', cash: 'closed_full_cash',
  partialcash: 'partial_cash', partial: 'partial_cash',
  replaced: 'replaced',
  redeposit: 'redeposit', redeposited: 'redeposit',
  baddebt: 'bad_debt',
  partyflagged: 'party_flagged', flagged: 'party_flagged',
}

/** The statuses create_cheque accepts for a new cheque from an admin. */
export const IMPORTABLE_STATUSES: ChequeStatus[] = ['in_office', 'with_agent', 'paid_at_office']

export function parseStatus(c: Cell): Parsed<ChequeStatus> {
  const key = cellText(c).toLowerCase().replace(/[^a-z]/g, '')
  const s = STATUS_WORDS[key]
  return s ? { ok: true, value: s } : { ok: false, reason: `status "${cellText(c)}" is not one the app knows` }
}

// Writes tests/fixtures/fake-cheques.xlsx: a FAKE cheque sheet (invented names only) for the import tests.
// Run: node scripts/make-import-fixture.mjs
import * as XLSX from 'xlsx'
import { writeFileSync } from 'node:fs'

const serial = (y, m, d) => (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000
const date = (y, m, d) => ({ t: 'n', v: serial(y, m, d), z: 'yyyy-mm-dd' })

const rows = [
  ['Cheque register (FAKE DATA for tests)'],
  ['S.N.', 'Party Name', 'Bank', 'Cheque No', 'Amount (Rs)', 'Received Date', 'Maturity Date', 'Agent', 'Remarks'],
  [1, 'Test Traders Pvt', 'Test Bank Himalaya', 100001, 125000, '2083-08-01', '2083-08-20', '', ''],
  [2, 'Demo Kirana Pasal', 'Test Bank Everest Ltd.', '000123456', 'Rs. 48,500/-', date(2026, 11, 20), '15/09/2083', '', 'first cheque'],
  [3, 'Demo Hardware', 'New Valley SACCOS', 223344, 22000, '2083-08-10', date(2083, 9, 1), '', ''],
  [4, 'Demo Hardware', 'New Valley Saccos', '223-344', 22000, '2083-08-10', '2083-09-01', '', 'typed twice'],
  [5, '', 'Test Bank Himalaya', 555, 'abc', '', '2083-09-01', '', ''],
  [6, 'Sample Agro Udhyog', 'Test Bank Himalaya', 778899, 15000, '2083-08-05', '2083-08-25', 'Ghost Agent', ''],
  [7, 'Sample Stationers', 'Test Bank Everest', 990011, '१२,५००', '2083/08/12', '2083-10-01', '', ''],
]
const ws = XLSX.utils.aoa_to_sheet(rows)
// aoa_to_sheet keeps the {t,v,z} objects as cells.
const wb = XLSX.utils.book_new()
XLSX.utils.book_append_sheet(wb, ws, 'Cheques')
XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([]), 'Empty')
writeFileSync(new URL('../tests/fixtures/fake-cheques.xlsx', import.meta.url), XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }))
console.log('wrote tests/fixtures/fake-cheques.xlsx')

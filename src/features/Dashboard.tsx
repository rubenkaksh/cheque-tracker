import { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, Button, Empty, Input, Segmented, Select, Spin, Statistic, Typography } from 'antd'
import { AppstoreOutlined, FileExcelOutlined, UnorderedListOutlined } from '@ant-design/icons'
import { ACCEPT } from './import/readWorkbook'
import { listAllowedTransitions, listCheques, type AllowedTransition, type Cheque } from '../data/chequeRepo'
import { useAuth } from '../lib/auth'
import { ALL_STATUSES, isTerminal, labelFor, type ChequeStatus } from '../data/transitions'
import { bsMonthRange, formatAdAsBs, formatBsAd, todayKathmandu } from '../lib/bsdate'
import ChequeTable from './ChequeTable'
import ChequeWidget from './ChequeWidget'

// Owner 2026-12-01: 'Critical today' and 'This week' replaced by 'This month', shown as a table.
type Range = 'today' | 'overdue' | 'followup' | 'month' | 'all'
type Layout = 'list' | 'grid'

const LAYOUT_KEY = 'ct.dashboard.layout'

function readLayout(): Layout {
  try {
    return localStorage.getItem(LAYOUT_KEY) === 'grid' ? 'grid' : 'list'
  } catch {
    return 'list'
  }
}

function writeLayout(layout: Layout) {
  try {
    localStorage.setItem(LAYOUT_KEY, layout)
  } catch {
    // storage unavailable (private mode, quota): keep the in-memory choice only
  }
}

export default function Dashboard({
  onNew = () => {},
  onImport,
}: {
  onNew?: () => void
  /** Admin only: the chosen spreadsheet opens the import preview. */
  onImport?: (file: File) => void
}) {
  const today = todayKathmandu()
  const { role } = useAuth()
  const fileInput = useRef<HTMLInputElement>(null)
  const [layout, setLayout] = useState<Layout>(readLayout)
  useEffect(() => {
    writeLayout(layout)
  }, [layout])
  const [allowed, setAllowed] = useState<AllowedTransition[]>([])
  const [all, setAll] = useState<Cheque[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [range, setRange] = useState<Range>('today')
  const [status, setStatus] = useState<ChequeStatus | undefined>()
  const [bank, setBank] = useState<string | undefined>()
  const [q, setQ] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      setAll(await listCheques())
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Could not load cheques')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    listAllowedTransitions()
      .then(setAllowed)
      .catch(() => setAllowed([]))
  }, [])

  const movesFor = (from: ChequeStatus): ChequeStatus[] =>
    allowed.filter((a) => a.role === role && a.from === from).map((a) => a.to)

  const open = all.filter((c) => !isTerminal(c.status))
  const dueToday = open.filter((c) => c.maturityDate === today).length
  const overdueCount = open.filter((c) => c.maturityDate < today).length
  const followUpCount = open.filter((c) => c.nextActionDate && c.nextActionDate <= today).length
  const banks = Array.from(new Set(all.map((c) => c.bank))).sort()

  const month = bsMonthRange(today)
  const needle = q.trim().toLowerCase().replace(/[\s-]/g, '')
  const rows: Cheque[] = all
    .filter((c) => {
      const o = !isTerminal(c.status)
      if (range === 'today' && !(o && c.maturityDate === today)) return false
      if (range === 'overdue' && !(o && c.maturityDate < today)) return false
      if (range === 'followup' && !(o && c.nextActionDate && c.nextActionDate <= today)) return false
      if (range === 'month' && !(c.maturityDate >= month.startAd && c.maturityDate <= month.endAd)) return false
      if (status && c.status !== status) return false
      if (bank && c.bank !== bank) return false
      if (needle) {
        const hay = `${c.party} ${c.chequeNoNorm}`.toLowerCase().replace(/[\s-]/g, '')
        if (!hay.includes(needle)) return false
      }
      return true
    })
    .sort((a, b) => a.maturityDate.localeCompare(b.maturityDate))

  return (
    <div className="mx-auto max-w-6xl p-3 sm:p-6">
      <div className="flex items-center justify-between gap-2">
        <Typography.Title level={2} style={{ marginBottom: 0 }}>
          Dashboard
        </Typography.Title>
        <div className="flex items-center gap-2">
          <div className={range === 'month' ? 'hidden' : 'hidden lg:block'} data-testid="layout-toggle">
            <Segmented<Layout>
              aria-label="Card layout"
              value={layout}
              onChange={setLayout}
              options={[
                { value: 'list', icon: <UnorderedListOutlined />, label: <span className="sr-only">List</span> },
                { value: 'grid', icon: <AppstoreOutlined />, label: <span className="sr-only">Grid</span> },
              ]}
            />
          </div>
          {role === 'admin' && onImport && (
            <>
              <Button size="large" icon={<FileExcelOutlined style={{ color: '#2f7d4f' }} />} onClick={() => fileInput.current?.click()} data-testid="import-excel" aria-label="Import from Excel file" title="Import from Excel">
                <span className="hidden sm:inline">Import from Excel</span>
              </Button>
              <input
                ref={fileInput}
                type="file"
                accept={ACCEPT}
                className="hidden"
                aria-label="Import from Excel"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  e.target.value = ''
                  if (f) onImport(f)
                }}
              />
            </>
          )}
          <Button type="primary" size="large" onClick={onNew}>
            New cheque
          </Button>
        </div>
      </div>
      <div data-testid="today" className="mb-4 text-muted">
        Today: {formatAdAsBs(today)} ({formatBsAd(today)})
      </div>

      <div className="mb-4 grid grid-cols-3 gap-3">
        <Statistic title="Due today" value={dueToday} />
        <Statistic title="Overdue" value={overdueCount} styles={{ content: { color: '#c65a4c' } }} />
        <Statistic title="Total open" value={open.length} />
      </div>

      <div className="mb-4 flex flex-col gap-3">
        <div className="overflow-x-auto">
          <Segmented<Range>
            value={range}
            onChange={setRange}
            options={[
              { label: 'Due today', value: 'today' },
              { label: 'Overdue', value: 'overdue' },
              { label: `Follow-ups due (${followUpCount})`, value: 'followup' },
              { label: `This month (${month.label})`, value: 'month' },
              { label: 'All', value: 'all' },
            ]}
          />
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <Select
            allowClear
            placeholder="Status"
            value={status}
            onChange={setStatus}
            options={ALL_STATUSES.map((s) => ({ value: s, label: labelFor(s) }))}
          />
          <Select
            allowClear
            placeholder="Bank"
            value={bank}
            onChange={setBank}
            options={banks.map((b) => ({ value: b, label: b }))}
          />
          <Input.Search
            allowClear
            placeholder="Party or cheque no"
            onChange={(e) => setQ(e.target.value)}
            onSearch={setQ}
          />
        </div>
      </div>

      {loadError ? (
        <Alert
          type="error"
          showIcon
          message={loadError}
          action={
            <Button size="small" onClick={() => void load()}>
              Retry
            </Button>
          }
        />
      ) : loading && all.length === 0 ? (
        <Spin className="!block !my-8" />
      ) : range === 'month' ? (
        <ChequeTable cheques={rows} showAgent />
      ) : rows.length === 0 ? (
        <Empty description="No cheques match" />
      ) : (
        <div
          data-testid="cheque-list"
          data-layout={layout}
          className={
            layout === 'grid' ? 'grid grid-cols-1 gap-3 lg:grid-cols-2' : 'grid grid-cols-1 gap-3'
          }
        >
          {rows.map((c) => (
            <ChequeWidget
              key={c.id}
              cheque={c}
              overdue={!isTerminal(c.status) && c.maturityDate < today}
              allowedTo={movesFor(c.status)}
              onChanged={() => void load()}
            />
          ))}
        </div>
      )}
    </div>
  )
}

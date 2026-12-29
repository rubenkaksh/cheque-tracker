import { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, Badge, Button, Empty, Input, Segmented, Select, Spin, Statistic, Switch, Typography } from 'antd'
import { CalendarOutlined, FileExcelOutlined, FilterOutlined, ProfileOutlined, ScheduleOutlined, SearchOutlined } from '@ant-design/icons'
import { ACCEPT } from './import/readWorkbook'
import { addDays, listAllowedTransitions, listCheques, type AllowedTransition, type Cheque } from '../data/chequeRepo'
import { useAuth } from '../lib/auth'
import { useStatusLabel } from './useStatusLabel'
import { ALL_STATUSES, isTerminal, multiHopPaths, visibleRows, type ChequeStatus } from '../data/transitions'
import { bsMonthRange, formatAdAsBs, formatBsAd, todayKathmandu } from '../lib/bsdate'
import ChequeTable from './ChequeTable'
import type { MoveSpec } from './MoveHost'
import ChequeWidget from './ChequeWidget'
import { inBouncedList, isOverdue } from '../lib/overdue'
import Popup from './Popup'
import { STATUS_ICONS } from './statusIcons'
import { toPaisa } from '../lib/money'
import { isPartPaid, outstandingOf } from '../lib/balance'
import { confirmDeleteCheque } from './confirmDelete'
import AmountSlider from './AmountSlider'
import ViewModeSwitch, { useViewMode } from './ViewModeSwitch'
import { useHidePaid } from '../lib/useStored'
import TomorrowSection from './TomorrowSection'
import BulkBar from './bulk/BulkBar'
import SelectableCard from './bulk/SelectableCard'
import SelectToolbar from './bulk/SelectToolbar'
import { useSelection } from './bulk/useSelection'

// Owner 2026-12-01: 'Critical today' and 'This week' replaced by 'This month', shown as a table.
// Owner 2026-12-01: 'Follow-ups due' removed; 'Overdue' became 'Bounced'.
// Owner 2026-12-03: statuses change only when a user moves them, never automatically. An overdue cheque keeps its
// status (red stripe only); the Bounced tab and count also list overdue ones (see inBouncedList). Automation comes later.
// Owner 2026-12-03: All is the same table as This month, over every date.
type Range = 'today' | 'bounced' | 'month' | 'all'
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
  const labelFor = useStatusLabel()
  const fileInput = useRef<HTMLInputElement>(null)
  const [allowed, setAllowed] = useState<AllowedTransition[]>([])
  const [all, setAll] = useState<Cheque[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [range, setRange] = useState<Range>('today')
  const [status, setStatus] = useState<ChequeStatus | undefined>()
  const [bank, setBank] = useState<string | undefined>()
  const [q, setQ] = useState('')
  // Amount range in rupees as typed; empty = no bound. Filters are edited in a popup and applied together.
  const [minAmt, setMinAmt] = useState('')
  const [maxAmt, setMaxAmt] = useState('')
  const [filtersOpen, setFiltersOpen] = useState(false)
  // Id of the one card in inline edit. While set, every other card is inert and re-sorting actions are off.
  const [editingId, setEditingId] = useState<string | null>(null)
  const editLocked = editingId !== null
  const longRange = range === 'month' || range === 'all'
  const { mode, layout, setMode } = useViewMode('dashboard', range, longRange, 'list')
  const [hidePaid, setHidePaid] = useHidePaid()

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
    visibleRows(allowed).filter((a) => a.role === role && a.from === from).map((a) => a.to)
  const pathsFor = (from: ChequeStatus) => (role === 'admin' || role === 'agent' ? multiHopPaths(role, from, allowed) : {})
  const moveSpec = (c: Cheque): MoveSpec => ({ allowedTo: movesFor(c.status), pathTo: pathsFor(c.status) })

  const open = all.filter((c) => !isTerminal(c.status))
  // Owner 2026-12-03: "Today" = total cheques maturing today, any status (was open ones only, "Due today").
  const todayCount = all.filter((c) => c.maturityDate === today).length
  const bouncedCount = all.filter((c) => inBouncedList(c, today)).length
  const banks = Array.from(new Set(all.map((c) => c.bank))).sort()

  const bound = (v: string): bigint | null => {
    if (v.trim() === '') return null
    try {
      return BigInt(toPaisa(v))
    } catch {
      return null
    }
  }
  const minP = bound(minAmt)
  const maxP = bound(maxAmt)
  const badAmt = (v: string) => v.trim() !== '' && bound(v) === null
  const needle = q.trim().toLowerCase().replace(/[\s-]/g, '')
  // Owner: a search looks through ALL cheques, whichever tab is open; "Hide paid in full" must not hide a match.
  const searching = needle !== ''
  const hidingPaid = hidePaid && !searching
  const activeFilters = [status, bank, minP !== null || maxP !== null ? 'amount' : undefined, hidingPaid ? 'paid' : undefined].filter(Boolean).length
  const maxAmountPaisa = all.reduce((m, c) => (c.amountPaisa > m ? c.amountPaisa : m), 0n)

  const month = bsMonthRange(today)
  const balanceText = q.trim().replace(/^(?:remaining\s+)?npr\s*/i, '').trim()
  const searchAmount = /^\d[\d,]*(?:\.\d{1,2})?$/.test(balanceText) ? bound(balanceText) : null
  const passesFilters = (c: Cheque) => {
    if (status && c.status !== status) return false
    if (hidingPaid && c.status === 'closed_full_cash') return false
    if (bank && c.bank !== bank) return false
    if (minP !== null && c.amountPaisa < minP) return false
    if (maxP !== null && c.amountPaisa > maxP) return false
    if (searching) {
      const hay = `${c.party} ${c.chequeNoNorm}`.toLowerCase().replace(/[\s-]/g, '')
      if (!hay.includes(needle) && !(isPartPaid(c) && searchAmount !== null && outstandingOf(c) === searchAmount)) return false
    }
    return true
  }
  const rows: Cheque[] = all
    .filter((c) => {
      if (searching) return passesFilters(c)
      if (range === 'today' && c.maturityDate !== today) return false
      if (range === 'bounced' && !inBouncedList(c, today)) return false
      if (range === 'month' && !(c.maturityDate >= month.startAd && c.maturityDate <= month.endAd)) return false
      return passesFilters(c)
    })
    .sort((a, b) => a.maturityDate.localeCompare(b.maturityDate))
  const tomorrow = addDays(today, 1)
  const showTomorrow = range === 'today' && !searching
  const tomorrowRows = showTomorrow ? all.filter((c) => c.maturityDate === tomorrow && passesFilters(c)) : []
  const shownCount = rows.length + tomorrowRows.length
  const selection = useSelection(loadError ? [] : [...rows, ...tomorrowRows], load)

  /** One section's cheques, as a table or as cards. */
  const listing = (list: Cheque[], emptyText: string | undefined, testId: string) =>
    mode === 'table' ? (
      <ChequeTable
        cheques={list}
        emptyText={emptyText}
        showAgent
        onDelete={role === 'admin' ? (c) => confirmDeleteCheque(c, () => void load()) : undefined}
        moveFor={moveSpec}
        onChanged={() => void load()}
        selection={selection.selecting ? selection : undefined}
      />
    ) : list.length === 0 ? (
      <Empty description="No cheques match" />
    ) : (
      <div
        data-testid={testId}
        data-layout={layout}
        className={
          layout === 'grid' ? 'grid grid-cols-1 gap-3 lg:grid-cols-2' : 'grid grid-cols-1 gap-3'
        }
      >
        {list.map((c) => (
          <SelectableCard key={c.id} cheque={c} selection={selection}>
            <ChequeWidget
              cheque={c}
              overdue={isOverdue(c, today)}
              allowedTo={movesFor(c.status)}
              pathTo={pathsFor(c.status)}
              onChanged={() => void load()}
              locked={editLocked && editingId !== c.id}
              onEditingChange={(on) => setEditingId((cur) => (on ? c.id : cur === c.id ? null : cur))}
            />
          </SelectableCard>
        ))}
      </div>
    )

  return (
    <div className="mx-auto max-w-6xl p-3 sm:p-6">
      <div className="flex items-center justify-between gap-2">
        <Typography.Title level={2} style={{ marginBottom: 0 }}>
          Dashboard
        </Typography.Title>
        <div className="flex items-center gap-2">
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
          <Button type="primary" size="large" onClick={onNew} disabled={editLocked}>
            New cheque
          </Button>
        </div>
      </div>
      <div data-testid="today" className="mb-4 text-muted">
        Today: {formatAdAsBs(today)} ({formatBsAd(today)})
      </div>

      <div className="mb-4 grid grid-cols-3 gap-3">
        <Statistic title="Today" prefix={<CalendarOutlined aria-hidden />} value={todayCount} />
        <Statistic title="Bounced" prefix={STATUS_ICONS.bounced} value={bouncedCount} styles={{ content: { color: '#c65a4c' } }} />
        <Statistic title="Total open" prefix={<ProfileOutlined aria-hidden />} value={open.length} />
      </div>

      <div className="mb-4 flex flex-col gap-3">
        <div className="overflow-x-auto">
          <Segmented<Range>
            disabled={editLocked}
            value={range}
            onChange={(r) => {
              selection.cancel()
              setRange(r)
            }}
            // Phones: four equal tabs, icon above label, so none scrolls out of view.
            className="w-full sm:w-auto [&_.ant-segmented-item]:flex-1 sm:[&_.ant-segmented-item]:flex-none [&_.ant-segmented-item-label]:!px-1 sm:[&_.ant-segmented-item-label]:!px-3"
            options={[
              { value: 'today' as const, icon: <CalendarOutlined />, text: 'Today' },
              { value: 'bounced' as const, icon: STATUS_ICONS.bounced, text: 'Bounced' },
              { value: 'month' as const, icon: <ScheduleOutlined />, text: 'This month', extra: ` (${month.label})` },
              { value: 'all' as const, icon: <ProfileOutlined />, text: 'All' },
            ].map((o) => ({
              value: o.value,
              label: (
                <span className="flex flex-col items-center py-1 text-xs leading-4 sm:flex-row sm:gap-1.5 sm:py-0 sm:text-sm sm:leading-7">
                  {o.icon}
                  <span>
                    {o.text}
                    {o.extra && <span className="hidden sm:inline">{o.extra}</span>}
                  </span>
                </span>
              ),
            }))}
          />
        </div>
        <div className="flex gap-2">
          <Badge count={activeFilters} offset={[-4, 4]}>
            <Button icon={<FilterOutlined />} onClick={() => setFiltersOpen(true)} data-testid="open-filters" disabled={editLocked}>
              Filters
            </Button>
          </Badge>
          <Input.Search
            disabled={editLocked}
            allowClear
            placeholder="Party or cheque no"
            aria-label="Search party, cheque number or remaining amount"
            title="Search party, cheque number or remaining amount"
            onChange={(e) => setQ(e.target.value)}
            onSearch={setQ}
          />
          <ViewModeSwitch value={mode} onChange={setMode} disabled={editLocked} />
        </div>
      </div>

      <Popup title="Filters" open={filtersOpen} onClose={() => setFiltersOpen(false)}>
        <div className="flex flex-col gap-3" data-testid="filters-popup">
          <label className="flex flex-col gap-1 text-sm">
            Status
            <Select
              allowClear
              placeholder="Any status"
              value={status}
              onChange={setStatus}
              options={ALL_STATUSES.map((s) => ({ value: s, label: (
                  <span className="inline-flex items-center gap-2">
                    {STATUS_ICONS[s]}
                    {labelFor(s)}
                  </span>
                ),
              }))}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Bank
            <Select
              allowClear
              placeholder="Any bank"
              value={bank}
              onChange={setBank}
              options={banks.map((b) => ({ value: b, label: b }))}
            />
          </label>
          <div className="flex flex-col gap-1 text-sm">
            Amount (Rs)
            <div className="grid grid-cols-2 gap-2">
              <Input
                inputMode="decimal"
                placeholder="Min"
                aria-label="Minimum amount"
                value={minAmt}
                status={badAmt(minAmt) ? 'error' : undefined}
                onChange={(e) => setMinAmt(e.target.value)}
              />
              <Input
                inputMode="decimal"
                placeholder="Max"
                aria-label="Maximum amount"
                value={maxAmt}
                status={badAmt(maxAmt) ? 'error' : undefined}
                onChange={(e) => setMaxAmt(e.target.value)}
              />
            </div>
            {(badAmt(minAmt) || badAmt(maxAmt)) && <span className="text-xs text-red">Enter a number like 25,000 or 1500.50</span>}
            {minP !== null && maxP !== null && minP > maxP && <span className="text-xs text-red">Min is above max: nothing will match</span>}
            <AmountSlider
              maxPaisa={maxAmountPaisa}
              min={minP}
              max={maxP}
              onChange={(lo, hi) => {
                setMinAmt(lo)
                setMaxAmt(hi)
              }}
            />
            <span className="text-xs text-muted">Filters by cheque amount</span>
          </div>
          <label className="flex items-center justify-between gap-3 text-sm">
            <span className="inline-flex items-center gap-2">
              {STATUS_ICONS.closed_full_cash}
              <span>
                Hide paid in full
                <span className="block text-xs text-muted">{searching ? 'Inactive while searching · search includes paid cheques' : 'All date views'}</span>
              </span>
            </span>
            <Switch checked={hidePaid} onChange={setHidePaid} aria-label="Hide paid in full" />
          </label>
          <div className="mt-2 flex justify-between gap-2">
            <Button
              onClick={() => {
                setStatus(undefined)
                setBank(undefined)
                setMinAmt('')
                setMaxAmt('')
                setHidePaid(false)
              }}
            >
              Clear all
            </Button>
            <Button type="primary" onClick={() => setFiltersOpen(false)}>
              Show {shownCount} cheque{shownCount === 1 ? '' : 's'}
            </Button>
          </div>
        </div>
      </Popup>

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
      ) : (
        <>
          <SelectToolbar selection={selection} disabled={editLocked} />
          {searching && (
            <div className="mb-2 flex items-center gap-2 text-sm text-muted">
              <SearchOutlined aria-hidden />
              <span>Searching all cheques</span>
            </div>
          )}
          {listing(rows, range === 'month' && activeFilters === 0 && !searching ? undefined : 'No cheques match', 'cheque-list')}
          {showTomorrow && (
            <TomorrowSection date={tomorrow} cheques={tomorrowRows}>
              {listing(tomorrowRows, 'Nothing matures tomorrow', 'tomorrow-list')}
            </TomorrowSection>
          )}
        </>
      )}
      <BulkBar selection={selection} specFor={moveSpec} />
    </div>
  )
}

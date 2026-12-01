/**
 * Excel import: pick a file, map its columns, review the preview, confirm, see per-row results.
 * The file is parsed in the browser and never leaves the device; nothing is written before confirm.
 */

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Alert, Button, Checkbox, Empty, Modal, Progress, Result, Segmented, Select, Spin, Tag, Typography, Upload } from 'antd'
import {
  CheckCircleFilled,
  CloseCircleFilled,
  CopyOutlined,
  EditFilled,
  ExclamationCircleOutlined,
  FileExcelOutlined,
  InboxOutlined,
  LockOutlined,
  MinusCircleFilled,
  PlusCircleFilled,
  SyncOutlined,
  WarningFilled,
} from '@ant-design/icons'
import { listAgents, listBanks, listCheques, listParties } from '../../data/chequeRepo'
import { formatAdAsBs, todayKathmandu } from '../../lib/bsdate'
import { formatNpr } from '../../lib/money'
import { cellText } from './cells'
import { FIELDS, detectHeaderRow, initialMapping, missingRequired, rememberMapping, type Field, type Mapping } from './mapping'
import { buildPreview, type PreviewContext, type PreviewRow, type RowKind } from './preview'
import { ACCEPT, readWorkbook, type SheetData } from './readWorkbook'
import { runImport, rowsToWrite, type Decision, type ImportSummary, type Outcome } from './runImport'
import { buildDirectoryPreview, classifySheet, dirRowsToWrite, reloadDirectory, runDirectoryImport, type DirKind, type DirPreview, type DirResult } from './directory'

const KIND: Record<RowKind, { label: string; icon: ReactNode; color: string; bg: string }> = {
  new: { label: 'New', icon: <PlusCircleFilled />, color: '#2f7d4f', bg: '#e8f3ec' },
  match: { label: 'Already in the app', icon: <SyncOutlined />, color: '#2c5d8a', bg: '#e8eff6' },
  dup: { label: 'Repeated in file', icon: <CopyOutlined />, color: '#a66a10', bg: '#fbf1df' },
  error: { label: "Can't read", icon: <WarningFilled />, color: '#b5473a', bg: '#f8e9e6' },
}

const DIR_KIND: Record<DirKind, { label: string; icon: ReactNode; color: string; bg: string }> = {
  new: { label: 'New', icon: <PlusCircleFilled />, color: '#2f7d4f', bg: '#e8f3ec' },
  update: { label: 'Changed', icon: <EditFilled />, color: '#2c5d8a', bg: '#e8eff6' },
  same: { label: 'Same as app', icon: <CheckCircleFilled />, color: '#6b6b62', bg: '#efefe9' },
  dup: { label: 'Repeated in file', icon: <CopyOutlined />, color: '#a66a10', bg: '#fbf1df' },
  error: { label: "Can't read", icon: <WarningFilled />, color: '#b5473a', bg: '#f8e9e6' },
}

const OUTCOME: Record<Outcome, { label: string; icon: ReactNode; color: string }> = {
  created: { label: 'Added', icon: <CheckCircleFilled />, color: '#2f7d4f' },
  updated: { label: 'Updated', icon: <EditFilled />, color: '#2c5d8a' },
  skipped: { label: 'Not imported', icon: <MinusCircleFilled />, color: '#8a8a80' },
  failed: { label: 'Failed', icon: <CloseCircleFilled />, color: '#b5473a' },
}

const npr = (p: bigint) => formatNpr(Number(p))

type Phase =
  | { k: 'pick' }
  | { k: 'loading'; name: string }
  | { k: 'error'; message: string }
  | { k: 'empty'; name: string }
  | { k: 'preview' }
  | { k: 'importing'; done: number; total: number }
  | { k: 'result'; summary: ImportSummary }

export default function ImportPage({ file, onDone }: { file?: File | null; onDone: () => void }) {
  const [phase, setPhase] = useState<Phase>({ k: 'pick' })
  const [fileName, setFileName] = useState('')
  const [sheets, setSheets] = useState<SheetData[]>([])
  const [sheetIdx, setSheetIdx] = useState(0)
  const [dirSheets, setDirSheets] = useState<{ kind: 'parties' | 'banks'; sheet: SheetData; headerAt: number }[]>([])
  const [mapping, setMapping] = useState<Mapping>({})
  const [remembered, setRemembered] = useState(false)
  const [ctx, setCtx] = useState<PreviewContext | null>(null)
  const [skipBanks, setSkipBanks] = useState<Set<string>>(new Set())
  const [skipParties, setSkipParties] = useState<Set<string>>(new Set())
  const [decisions, setDecisions] = useState<Map<number, Decision>>(new Map())
  const [filter, setFilter] = useState<RowKind | 'all'>('all')

  const sheet = sheets[sheetIdx]
  const headerAt = useMemo(() => (sheet ? detectHeaderRow(sheet.rows.map((r) => r.cells)) : 0), [sheet])
  const headers = useMemo(() => (sheet?.rows[headerAt]?.cells ?? []).map((c) => cellText(c).trim()), [sheet, headerAt])
  const dataRows = useMemo(() => (sheet ? sheet.rows.slice(headerAt + 1) : []), [sheet, headerAt])

  useEffect(() => {
    if (!sheet) return
    const m = initialMapping(headers)
    setMapping(m.mapping)
    setRemembered(m.remembered)
  }, [sheet, headers])

  async function open(f: File) {
    setFileName(f.name)
    setPhase({ k: 'loading', name: f.name })
    try {
      const [book, cheques, banks, parties, agents] = await Promise.all([
        f.arrayBuffer().then((b) => readWorkbook(b, f.name)),
        listCheques(),
        listBanks(true),
        listParties(),
        listAgents(),
      ])
      const withRows = book.filter((s) => s.rows.length > 1)
      setCtx({ cheques, banks, parties, agents, today: todayKathmandu() })
      if (withRows.length === 0) {
        setPhase({ k: 'empty', name: f.name })
        return
      }
      const chequeSheets: SheetData[] = []
      const dirs: typeof dirSheets = []
      for (const s of withRows) {
        const h = detectHeaderRow(s.rows.map((r) => r.cells))
        const kind = classifySheet(s.name, s.rows[h].cells.map((c) => cellText(c).trim()))
        if (kind === 'cheques') chequeSheets.push(s)
        else dirs.push({ kind, sheet: s, headerAt: h })
      }
      setDirSheets(dirs)
      setSheets(chequeSheets)
      setSheetIdx(0)
      setDecisions(new Map())
      setFilter('all')
      setPhase({ k: 'preview' })
    } catch (e) {
      setPhase({
        k: 'error',
        message: `Could not read "${f.name}". ${e instanceof Error ? e.message : ''} Save it as .xlsx and try again.`,
      })
    }
  }

  useEffect(() => {
    if (file) void open(file)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file])

  const preview = useMemo(
    () => (ctx && sheet ? buildPreview(dataRows, mapping, ctx, { skipBanks, skipParties }) : null),
    [ctx, sheet, dataRows, mapping, skipBanks, skipParties],
  )
  const missing = missingRequired(mapping)
  const writes = preview && missing.length === 0 ? rowsToWrite(preview, decisions) : []

  function confirm() {
    if (!preview) return
    const updates = writes.filter((r) => r.kind === 'match').length
    Modal.confirm({
      title: `Import ${writes.length} cheque${writes.length === 1 ? '' : 's'}?`,
      icon: <FileExcelOutlined style={{ color: '#2f7d4f' }} />,
      content: (
        <div>
          {writes.length - updates} new, {updates} updated. Rows that are repeated or can't be read are left out.
        </div>
      ),
      okText: 'Import',
      cancelText: 'Back to preview',
      onOk: async () => {
        rememberMapping(headers, mapping)
        setPhase({ k: 'importing', done: 0, total: writes.length })
        const summary = await runImport(preview, decisions, (done, total) => setPhase({ k: 'importing', done, total }))
        setPhase({ k: 'result', summary })
      },
    })
  }

  return (
    <div className="mx-auto max-w-5xl p-3 sm:p-6" data-testid="import-page">
      <div className="mb-3 flex items-center justify-between gap-2">
        <Typography.Title level={2} style={{ marginBottom: 0 }}>
          <FileExcelOutlined className="mr-2" style={{ color: '#2f7d4f' }} />
          Import from Excel
        </Typography.Title>
        <Button onClick={onDone}>Close</Button>
      </div>

      {phase.k === 'pick' && <Picker onFile={open} />}

      {phase.k === 'loading' && (
        <div className="py-16 text-center" data-testid="import-loading">
          <Spin size="large" />
          <div className="mt-3 text-muted">Reading {phase.name} on this device…</div>
        </div>
      )}

      {phase.k === 'error' && (
        <Result
          status="error"
          icon={<ExclamationCircleOutlined />}
          title="This file could not be read"
          subTitle={phase.message}
          extra={<Button onClick={() => setPhase({ k: 'pick' })}>Choose another file</Button>}
        />
      )}

      {phase.k === 'empty' && (
        <Empty
          image={<InboxOutlined style={{ fontSize: 56, color: '#8a8a80' }} />}
          description={`"${phase.name}" has no rows to import.`}
          data-testid="import-empty"
        >
          <Button onClick={() => setPhase({ k: 'pick' })}>Choose another file</Button>
        </Empty>
      )}

      {phase.k === 'preview' && !sheet && (
        <div className="flex flex-col gap-4" data-testid="import-preview">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <FileExcelOutlined /> <b>{fileName}</b>
            <span className="text-muted">no cheque sheet in this file</span>
            <Button size="small" onClick={() => setPhase({ k: 'pick' })}>
              Other file
            </Button>
          </div>
          {ctx &&
            dirSheets.map((d) => (
              <DirectorySection key={d.sheet.name} d={d} ctx={ctx} onWritten={(fresh) => setCtx({ ...ctx, ...fresh })} />
            ))}
        </div>
      )}

      {phase.k === 'preview' && preview && sheet && (
        <div className="flex flex-col gap-4" data-testid="import-preview">
          {ctx &&
            dirSheets.map((d) => (
              <DirectorySection key={d.sheet.name} d={d} ctx={ctx} onWritten={(fresh) => setCtx({ ...ctx, ...fresh })} />
            ))}
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <FileExcelOutlined /> <b>{fileName}</b>
            {sheets.length > 1 && (
              <Select
                size="small"
                value={sheetIdx}
                onChange={setSheetIdx}
                options={sheets.map((s, i) => ({ value: i, label: `Sheet: ${s.name}` }))}
              />
            )}
            <span className="text-muted">
              {dataRows.length} rows · headers on row {sheet.rows[headerAt]?.line}
            </span>
            <Button size="small" onClick={() => setPhase({ k: 'pick' })}>
              Other file
            </Button>
          </div>

          <MappingEditor
            headers={headers}
            sample={dataRows[0]?.cells.map((c) => cellText(c)) ?? []}
            mapping={mapping}
            remembered={remembered}
            onChange={(m) => {
              setMapping(m)
              setRemembered(false)
            }}
          />

          {missing.length > 0 ? (
            <Alert
              type="warning"
              showIcon
              message={`Choose a column for: ${missing.map((f) => f.label).join(', ')}`}
            />
          ) : (
            <>
              <DateNotes preview={preview} />
              {preview.rows.some((r) => r.data?.placeholderNo) && (
                <Alert
                  type="info"
                  showIcon
                  data-testid="import-placeholder-note"
                  message="Rows without a cheque number get one like dummy-k3f9a2"
                  description="The same row always gets the same number, so importing the file again adds nothing twice. Type the real number in later from the cheque's editor."
                />
              )}

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="import-groups">
                {(Object.keys(KIND) as RowKind[]).map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setFilter(filter === k ? 'all' : k)}
                    className="rounded-lg border-2 p-3 text-left"
                    style={{ background: KIND[k].bg, borderColor: filter === k ? KIND[k].color : 'transparent' }}
                    data-testid={`group-${k}`}
                  >
                    <div className="flex items-center gap-2 font-semibold" style={{ color: KIND[k].color }}>
                      {KIND[k].icon} {KIND[k].label}
                    </div>
                    <div className="mt-1 text-2xl font-bold">{preview.totals[k].count}</div>
                    <div className="text-sm text-muted">{npr(preview.totals[k].paisa)}</div>
                  </button>
                ))}
              </div>

              <Unknowns
                preview={preview}
                skipBanks={skipBanks}
                skipParties={skipParties}
                setSkipBanks={setSkipBanks}
                setSkipParties={setSkipParties}
              />

              <div className="flex flex-col gap-2">
                {preview.rows
                  .filter((r) => filter === 'all' || r.kind === filter)
                  .map((r) => (
                    <RowCard
                      key={r.line}
                      row={r}
                      decision={decisions.get(r.line) ?? 'skip'}
                      onDecision={(d) => setDecisions(new Map(decisions).set(r.line, d))}
                    />
                  ))}
                {preview.rows.length === 0 && <Empty description="No data rows under the headers." />}
              </div>
            </>
          )}

          <div className="sticky bottom-0 -mx-3 flex items-center justify-between gap-2 border-t bg-white p-3 sm:mx-0">
            <span className="text-sm">
              {writes.length} to write · nothing is saved until you confirm
            </span>
            <Button type="primary" size="large" disabled={writes.length === 0} onClick={confirm} data-testid="import-confirm">
              Import {writes.length}
            </Button>
          </div>
        </div>
      )}

      {phase.k === 'importing' && (
        <div className="py-16 text-center" data-testid="import-progress">
          <Progress type="circle" percent={phase.total ? Math.round((phase.done / phase.total) * 100) : 100} />
          <div className="mt-3">
            Writing {phase.done} of {phase.total}…
          </div>
        </div>
      )}

      {phase.k === 'result' && <ResultView summary={phase.summary} onDone={onDone} onAgain={() => setPhase({ k: 'pick' })} />}
    </div>
  )
}

function DirectorySection({
  d,
  ctx,
  onWritten,
}: {
  d: { kind: 'parties' | 'banks'; sheet: SheetData; headerAt: number }
  ctx: PreviewContext
  onWritten: (fresh: { parties: PreviewContext['parties']; banks: PreviewContext['banks'] }) => void
}) {
  const [state, setState] = useState<{ k: 'preview' } | { k: 'writing'; done: number; total: number } | { k: 'done'; results: DirResult[] }>({ k: 'preview' })
  const headers = d.sheet.rows[d.headerAt].cells.map((c) => cellText(c).trim())
  const p: DirPreview = useMemo(
    () => buildDirectoryPreview(d.kind, d.sheet.name, headers, d.sheet.rows.slice(d.headerAt + 1), ctx),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [d, ctx.parties, ctx.banks],
  )
  const writes = dirRowsToWrite(p)
  const plural = (n: number) => (d.kind === 'parties' ? (n === 1 ? 'party' : 'parties') : n === 1 ? 'bank' : 'banks')
  const fieldNames = d.kind === 'parties' ? 'phone and address' : 'colour'

  function confirm() {
    Modal.confirm({
      title: `Update ${writes.length} ${plural(writes.length)}?`,
      icon: <FileExcelOutlined style={{ color: '#2f7d4f' }} />,
      content: `${p.counts.new} new, ${p.counts.update} changed. Blank cells keep what the app has.`,
      okText: 'Update',
      cancelText: 'Back to preview',
      onOk: async () => {
        setState({ k: 'writing', done: 0, total: writes.length })
        const results = await runDirectoryImport(p, (done, total) => setState({ k: 'writing', done, total }))
        setState({ k: 'done', results })
        onWritten(await reloadDirectory())
      },
    })
  }

  return (
    <section className="rounded-lg border bg-white p-3" data-testid={`dir-${d.kind}`}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="font-semibold">
            Sheet "{d.sheet.name}": {d.kind === 'parties' ? 'party details' : 'bank colours'}
          </div>
          <div className="text-sm text-muted">
            Updates {fieldNames}. Blank cells keep what the app has.
          </div>
        </div>
        {state.k === 'preview' && (
          <Button type="primary" disabled={writes.length === 0} onClick={confirm} data-testid={`dir-${d.kind}-confirm`}>
            Update {writes.length} {plural(writes.length)}
          </Button>
        )}
      </div>

      {state.k === 'writing' && <Progress percent={state.total ? Math.round((state.done / state.total) * 100) : 100} />}

      {state.k === 'done' ? (
        <div className="flex flex-col gap-1" data-testid={`dir-${d.kind}-result`}>
          <div className="text-sm font-semibold">
            {state.results.filter((r) => r.outcome === 'created').length} added, {state.results.filter((r) => r.outcome === 'updated').length} updated,{' '}
            {state.results.filter((r) => r.outcome === 'failed').length} failed.
          </div>
          {state.results.map((r) => {
            const o = OUTCOME[r.outcome]
            return (
              <div key={r.line} className="flex items-start gap-2 text-sm">
                <span style={{ color: o.color }} title={o.label}>
                  {o.icon}
                </span>
                <span className="w-14 shrink-0 text-muted">Row {r.line}</span>
                <span>
                  <b>{r.name}</b> — {r.message}
                </span>
              </div>
            )
          })}
        </div>
      ) : (
        <>
          <div className="mb-2 flex flex-wrap gap-2">
            {(Object.keys(DIR_KIND) as DirKind[])
              .filter((k) => p.counts[k] > 0)
              .map((k) => (
                <span key={k} className="flex items-center gap-1 rounded px-2 py-1 text-sm font-semibold" style={{ background: DIR_KIND[k].bg, color: DIR_KIND[k].color }} data-testid={`dir-${d.kind}-${k}`}>
                  {DIR_KIND[k].icon} {DIR_KIND[k].label} {p.counts[k]}
                </span>
              ))}
          </div>
          {p.rows.length === 0 && <Empty description="No rows under the headers." />}
          <div className="flex flex-col gap-1">
            {p.rows
              .filter((r) => r.kind !== 'same')
              .map((r) => {
                const k = DIR_KIND[r.kind]
                return (
                  <div key={r.line} className="rounded border p-2 text-sm" data-testid={`dir-row-${r.line}`}>
                    <div className="flex items-center gap-2">
                      <span style={{ color: k.color }} title={k.label}>
                        {k.icon}
                      </span>
                      <span className="text-xs text-muted">Row {r.line}</span>
                      <b>{r.name || '—'}</b>
                      {r.kind === 'new' && d.kind === 'banks' && r.values.color && <Swatch c={r.values.color} />}
                    </div>
                    {r.kind === 'new' && (r.values.phone || r.values.address) && (
                      <div className="text-muted">{[r.values.phone, r.values.address].filter(Boolean).join(' · ')}</div>
                    )}
                    {r.changes.map((c) => (
                      <div key={c.field}>
                        {c.label}:{' '}
                        {c.field === 'color' ? (
                          <>
                            <Swatch c={c.from} /> → <Swatch c={c.to} />
                          </>
                        ) : (
                          <>
                            <s className="text-muted">{c.from || '—'}</s> → <b>{c.to}</b>
                          </>
                        )}
                      </div>
                    ))}
                    {r.kind === 'dup' && <div className="text-muted">Same name as row {r.dupOf}; only the first is used.</div>}
                    {r.reasons.map((x) => (
                      <div key={x} style={{ color: DIR_KIND.error.color }}>
                        {x}
                      </div>
                    ))}
                    {r.notes.map((x) => (
                      <div key={x} className="text-muted">
                        {x}
                      </div>
                    ))}
                  </div>
                )
              })}
          </div>
        </>
      )}
    </section>
  )
}

function Swatch({ c }: { c: string }) {
  return (
    <span className="inline-flex items-center gap-1 align-middle">
      <span className="inline-block h-4 w-4 rounded-full border" style={{ background: c }} aria-hidden />
      <code className="text-xs">{c}</code>
    </span>
  )
}

function Picker({ onFile }: { onFile: (f: File) => void }) {
  return (
    <div data-testid="import-picker">
      <Upload.Dragger
        accept={ACCEPT}
        multiple={false}
        showUploadList={false}
        beforeUpload={(f) => {
          onFile(f)
          return false
        }}
      >
        <p className="ant-upload-drag-icon">
          <FileExcelOutlined style={{ color: '#2f7d4f' }} />
        </p>
        <p className="ant-upload-text">Tap to choose your cheque sheet</p>
        <p className="ant-upload-hint">.xlsx, .xls or .csv. You see a preview before anything is saved.</p>
      </Upload.Dragger>
      <div className="mt-3 flex items-center gap-2 text-sm text-muted">
        <LockOutlined /> The file is read on this device only. It is not uploaded anywhere.
      </div>
    </div>
  )
}

function MappingEditor({
  headers,
  sample,
  mapping,
  remembered,
  onChange,
}: {
  headers: string[]
  sample: string[]
  mapping: Mapping
  remembered: boolean
  onChange: (m: Mapping) => void
}) {
  const options = [
    { value: -1, label: '— not in file —' },
    ...headers.map((h, i) => ({
      value: i,
      label: `${h || `Column ${i + 1}`}${sample[i] ? `  (e.g. ${sample[i].slice(0, 24)})` : ''}`,
    })),
  ]
  function set(f: Field, col: number) {
    const next: Mapping = { ...mapping }
    for (const k of Object.keys(next) as Field[]) if (next[k] === col) delete next[k]
    if (col < 0) delete next[f]
    else next[f] = col
    onChange(next)
  }
  return (
    <details className="rounded-lg border bg-white p-3" open data-testid="import-mapping">
      <summary className="cursor-pointer font-semibold">
        Columns {remembered && <Tag color="green">remembered from last time</Tag>}
      </summary>
      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
        {FIELDS.map((f) => (
          <label key={f.key} className="flex flex-col text-sm">
            <span>
              {f.label}
              {f.required && <span className="text-[#b5473a]"> *</span>}
            </span>
            <Select
              value={mapping[f.key] ?? -1}
              onChange={(v) => set(f.key, v)}
              options={options}
              status={f.required && mapping[f.key] === undefined ? 'warning' : undefined}
              aria-label={f.label}
            />
          </label>
        ))}
      </div>
    </details>
  )
}

function DateNotes({ preview }: { preview: ReturnType<typeof buildPreview> }) {
  const c = preview.calendars
  const tag = (label: string, x: { BS: number; AD: number }) =>
    x.BS + x.AD > 0 && (
      <Tag>
        {label}: {x.BS > 0 && `${x.BS} read as BS`}
        {x.BS > 0 && x.AD > 0 && ', '}
        {x.AD > 0 && `${x.AD} read as AD`}
      </Tag>
    )
  return (
    <div className="flex flex-wrap items-center gap-1 text-sm" data-testid="import-dates">
      <span className="text-muted">Dates:</span>
      {tag('Received', c.receivedDate)}
      {tag('Maturity', c.maturityDate)}
      {preview.receivedDefaulted > 0 && <Tag color="gold">{preview.receivedDefaulted} with no received date: today used</Tag>}
      <span className="text-muted">Years 2060 and later are taken as BS.</span>
    </div>
  )
}

function Unknowns({
  preview,
  skipBanks,
  skipParties,
  setSkipBanks,
  setSkipParties,
}: {
  preview: ReturnType<typeof buildPreview>
  skipBanks: Set<string>
  skipParties: Set<string>
  setSkipBanks: (s: Set<string>) => void
  setSkipParties: (s: Set<string>) => void
}) {
  const { unknownBanks, unknownParties, unknownAgents } = preview
  if (unknownBanks.length + unknownParties.length + unknownAgents.length === 0) return null
  const toggle = (set: Set<string>, key: string, on: boolean) => {
    const n = new Set(set)
    if (on) n.delete(key)
    else n.add(key)
    return n
  }
  return (
    <div className="rounded-lg border bg-white p-3 text-sm" data-testid="import-unknowns">
      <div className="mb-1 font-semibold">Not in the app yet</div>
      {unknownBanks.length > 0 && (
        <div className="mb-2">
          <div className="text-muted">Banks / SACCOS — tick to create:</div>
          {unknownBanks.map((u) => (
            <Checkbox
              key={u.key}
              checked={!skipBanks.has(u.key)}
              onChange={(e) => setSkipBanks(toggle(skipBanks, u.key, e.target.checked))}
            >
              {u.name} <span className="text-muted">(rows {u.lines.join(', ')})</span>
            </Checkbox>
          ))}
        </div>
      )}
      {unknownParties.length > 0 && (
        <div className="mb-2">
          <div className="text-muted">Parties — tick to create:</div>
          {unknownParties.map((u) => (
            <Checkbox
              key={u.key}
              checked={!skipParties.has(u.key)}
              onChange={(e) => setSkipParties(toggle(skipParties, u.key, e.target.checked))}
            >
              {u.name} <span className="text-muted">(rows {u.lines.join(', ')})</span>
            </Checkbox>
          ))}
        </div>
      )}
      {unknownAgents.length > 0 && (
        <div>
          <div className="text-muted">Agents — add them on the Agents page first, then open the file again:</div>
          {unknownAgents.map((u) => (
            <Tag key={u.key} color="red">
              {u.name} (rows {u.lines.join(', ')})
            </Tag>
          ))}
        </div>
      )}
    </div>
  )
}

function RowCard({ row, decision, onDecision }: { row: PreviewRow; decision: Decision; onDecision: (d: Decision) => void }) {
  const k = KIND[row.kind]
  const d = row.display
  const applying = row.changes.filter((c) => c.applies)
  return (
    <div
      className="rounded-lg border-l-4 bg-white p-3 shadow-sm"
      style={{ borderLeftColor: k.color }}
      data-testid={`row-${row.line}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span style={{ color: k.color }} title={k.label}>
            {k.icon}
          </span>
          <span className="text-xs text-muted">Row {row.line}</span>
          <span className="truncate font-semibold">{d.party || '—'}</span>
        </div>
        <span className="font-semibold">{d.amount || '—'}</span>
      </div>
      <div className="text-sm text-muted">
        {d.bank || '—'} · #{d.chequeNo || '—'}
        {row.data?.placeholderNo && ' (no cheque no in sheet)'}
        {row.data && ` · matures ${formatAdAsBs(row.data.maturityDate)}`}
      </div>
      {row.reasons.length > 0 && (
        <ul className="mt-1 list-disc pl-5 text-sm" style={{ color: KIND.error.color }}>
          {row.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
      {row.kind === 'dup' && <div className="mt-1 text-sm">Same cheque as row {row.dupOf}; only the first is imported.</div>}
      {row.kind === 'match' && (
        <div className="mt-1 text-sm">
          {row.changes.length === 0 ? (
            <span className="text-muted">Same as in the app.</span>
          ) : (
            <ul className="mb-1 pl-0">
              {row.changes.map((c) => (
                <li key={c.field} className="list-none">
                  {c.label}: <s className="text-muted">{c.from || '—'}</s> → <b>{c.to || '—'}</b>
                  {!c.applies && <span className="text-muted"> (change status on the board)</span>}
                </li>
              ))}
            </ul>
          )}
          {row.updateBlockedReason && <div className="text-muted">{row.updateBlockedReason}</div>}
          {row.canUpdate && applying.length > 0 && (
            <Segmented<Decision>
              size="small"
              value={decision}
              onChange={onDecision}
              options={[
                { value: 'skip', label: 'Keep app' },
                { value: 'update', label: 'Update from file' },
              ]}
            />
          )}
        </div>
      )}
    </div>
  )
}

function ResultView({ summary, onDone, onAgain }: { summary: ImportSummary; onDone: () => void; onAgain: () => void }) {
  const failed = summary.counts.failed > 0
  return (
    <div data-testid="import-result">
      <Result
        status={failed ? 'warning' : 'success'}
        title={failed ? 'Imported, with some rows failed' : 'Import finished'}
        subTitle={
          <span>
            {summary.counts.created} added, {summary.counts.updated} updated, {summary.counts.skipped} not imported,{' '}
            {summary.counts.failed} failed.
            {summary.banksCreated.length > 0 && ` New banks: ${summary.banksCreated.join(', ')}.`}
            {summary.partiesCreated.length > 0 && ` New parties: ${summary.partiesCreated.join(', ')}.`}
          </span>
        }
        extra={[
          <Button type="primary" key="done" onClick={onDone}>
            Back to dashboard
          </Button>,
          <Button key="again" onClick={onAgain}>
            Import another file
          </Button>,
        ]}
      />
      <div className="flex flex-col gap-1">
        {summary.results.map((r) => {
          const o = OUTCOME[r.outcome]
          return (
            <div key={r.line} className="flex items-start gap-2 rounded bg-white p-2 text-sm" data-testid={`result-${r.line}`}>
              <span style={{ color: o.color }} title={o.label}>
                {o.icon}
              </span>
              <span className="w-14 shrink-0 text-muted">Row {r.line}</span>
              <span className="min-w-0 flex-1">
                <b>{r.row.display.party || '—'}</b> · {r.row.display.amount} — {r.message}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}


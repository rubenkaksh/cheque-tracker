import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import sql from '../supabase/migrations/20261205000018_agent_drawing.sql?raw'
import { addDays, addMonths, setRepo, type Cheque, type ChequeRepo } from '../src/data/chequeRepo'
import { ALLOWED_ROWS, multiHopPaths, transitionsFor, visibleRows } from '../src/data/transitions'
import AgentActions, { type FormAction } from '../src/features/AgentActions'
import MoveHost from '../src/features/MoveHost'
import { menuEntries, lookOf } from '../src/features/menu'
import { AuthContext } from '../src/lib/auth'
import { todayKathmandu } from '../src/lib/bsdate'
import { makeFakeRepo } from './fakeRepo'

// the BS calendar has its own tests: here a date is just typed as AD ISO
vi.mock('../src/features/BsDateField', () => ({
  default: ({ label, value, onChange }: { label?: string; value?: string | null; onChange?: (v: string | null) => void }) => (
    <input aria-label={label} value={value ?? ''} onChange={(e) => onChange?.(e.target.value || null)} />
  ),
}))

type R = 'admin' | 'agent'
const today = todayKathmandu()

const cheque = (patch: Partial<Cheque>): Cheque => ({
  id: 'fake-2',
  bank: 'Test Bank Annapurna',
  party: 'Test Mart',
  chequeNoNorm: '100002',
  amountPaisa: 4850000n,
  receivedDate: addDays(today, -30),
  maturityDate: addDays(today, -3),
  status: 'with_agent',
  agent: 'Test Agent A',
  agentId: 'agent-1',
  version: 1,
  ...patch,
})

const keys = (c: Cheque, role: R) =>
  menuEntries(c, role, { allowedTo: transitionsFor(role)[c.status], pathTo: multiHopPaths(role, c.status) }).map((e) => e.key)

const as = (role: R, ui: React.ReactElement) =>
  render(
    <AuthContext.Provider value={{ session: null, role, loading: false, signOut: async () => {} }}>{ui}</AuthContext.Provider>,
  )

let repo: ChequeRepo
const on = () => vi.stubEnv('VITE_AGENT_DRAWING', 'on')
beforeEach(() => {
  vi.stubEnv('VITE_AGENT_DRAWING', '')
  repo = makeFakeRepo('admin')
  setRepo(repo)
})
afterEach(() => vi.unstubAllEnvs())

describe('the moves of the owner drawing (2026-12-04)', () => {
  it('ALLOWED_ROWS holds every row migration 0018 inserts', () => {
    const block = sql.slice(sql.indexOf('insert into public.allowed_transitions'))
    const rows = [...block.slice(0, block.indexOf(';')).matchAll(/\('(\w+)',\s*'(\w+)',\s*'(\w+)'\)/g)].map((m) => m.slice(1))
    expect(rows).toHaveLength(5)
    for (const [from, to, role] of rows) expect(ALLOWED_ROWS).toContainEqual({ from, to, role })
  })

  it('hides the five new rows until the flag is on', () => {
    expect(visibleRows(ALLOWED_ROWS)).toHaveLength(31)
    on()
    expect(visibleRows(ALLOWED_ROWS)).toHaveLength(36)
  })

  it('flag off: a New cheque offers none of the new moves', () => {
    for (const role of ['admin', 'agent'] as const) {
      const k = keys(cheque({}), role)
      for (const hidden of ['partial_cash', 'return', 'followup']) expect(k).not.toContain(hidden)
    }
    expect(keys(cheque({ status: 'bounced' }), 'agent')).toEqual(['partial_cash', 'closed_full_cash', 'refollow'])
  })

  it('flag on: New offers Deposited, Partial, Full, Returned and Follow up to agent and admin', () => {
    on()
    for (const role of ['admin', 'agent'] as const) {
      expect(keys(cheque({}), role)).toEqual(expect.arrayContaining(['deposited', 'partial_cash', 'closed_full_cash', 'return', 'followup']))
    }
    expect(lookOf('with_agent', 'agent').label).toBe('New')
    expect(lookOf('with_agent', 'admin').label).toBe('With agent')
  })

  it('flag on: Bounced and Partial offer follow up, return and a new cheque; only admin hands to an agent', () => {
    on()
    for (const status of ['bounced', 'partial_cash'] as const) {
      const agent = keys(cheque({ status }), 'agent')
      expect(agent).toEqual(expect.arrayContaining(['closed_full_cash', 'return', 'refollow', 'newcheque']))
      expect(agent).not.toContain('handover')
      expect(keys(cheque({ status }), 'admin')).toContain('handover')
      expect(keys(cheque({ status, agentId: undefined }), 'admin')).not.toContain('return')
    }
  })

  it('flag on: only a Bounced cheque with an agent can take a new cheque date', () => {
    on()
    for (const role of ['admin', 'agent'] as const) {
      expect(keys(cheque({ status: 'bounced' }), role)).toContain('followup')
      expect(keys(cheque({ status: 'bounced', agentId: undefined }), role)).not.toContain('followup')
      expect(keys(cheque({ status: 'partial_cash' }), role)).not.toContain('followup')
    }
  })
})

/** Opens the menu of a cheque from the fake repo and picks one entry. */
async function pick(role: R, id: string, name: string) {
  const c = (await repo.listCheques()).find((x) => x.id === id)!
  const done = vi.fn()
  as(
    role,
    <MoveHost
      cheque={c}
      spec={{ allowedTo: transitionsFor(role)[c.status], pathTo: multiHopPaths(role, c.status) }}
      origin={null}
      drag={false}
      token={null}
      onFinished={done}
    />,
  )
  fireEvent.click(await screen.findByRole('menuitem', { name }))
  return done
}

describe('MoveHost with the drawing on', () => {
  beforeEach(() => on())

  it('Full on a New cheque asks only for a note and records no cash form', async () => {
    const move = vi.spyOn(repo, 'transitionCheque')
    await pick('admin', 'fake-2', 'Closed (paid in full)')
    fireEvent.click(await screen.findByRole('button', { name: 'Move' }))
    expect(screen.queryByTestId('receipt-balance')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Amount (NPR)')).not.toBeInTheDocument()
    await userEvent.click(await screen.findByRole('button', { name: 'Move to Closed (paid in full)' }))
    await waitFor(() => expect(move).toHaveBeenCalled())
    expect(move.mock.calls[0].slice(0, 2)).toEqual(['fake-2', 'closed_full_cash'])
  })

  it('Full on a Bounced cheque fills in the balance, which cannot be edited', async () => {
    const receipt = vi.spyOn(repo, 'recordReceipt')
    await pick('admin', 'fake-5', 'Closed (paid in full)')
    fireEvent.click(await screen.findByRole('button', { name: 'Move' }))
    const amount = await screen.findByLabelText('Amount (NPR)')
    await waitFor(() => expect(amount).toHaveValue('22000.00'))
    expect(amount).toHaveAttribute('readonly')
    await userEvent.click(screen.getByRole('button', { name: 'Record' }))
    await waitFor(() => expect(receipt).toHaveBeenCalled())
    expect(receipt.mock.calls[0][0]).toMatchObject({ chequeId: 'fake-5', amountPaisa: 2200000n })
  })
})

describe('the action forms', () => {
  beforeEach(() => on())

  const open = async (action: FormAction, id: string, patch: Partial<Cheque> = {}) => {
    const c = { ...(await repo.listCheques()).find((x) => x.id === id)!, ...patch }
    const done = vi.fn()
    as('admin', <AgentActions cheque={c} action={action} onDone={done} />)
    return done
  }
  const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

  it('Returned sends the cheque back to the office and takes it off the agent', async () => {
    const done = await open('return', 'fake-2')
    await userEvent.click(screen.getByRole('button', { name: /Return to office/ }))
    await waitFor(() => expect(done).toHaveBeenCalled())
    const c = (await repo.listCheques()).find((x) => x.id === 'fake-2')!
    expect([c.status, c.agentId]).toEqual(['in_office', undefined])
    expect((await repo.listEvents('fake-2'))[0].kind).toBe('returned')
  })

  it('Follow up refuses today and a date past six months, then moves the cheque date', async () => {
    const spy = vi.spyOn(repo, 'postponeCheque')
    const done = await open('followup', 'fake-2')
    const save = () => userEvent.click(screen.getByRole('button', { name: /Save follow up/ }))
    type('Follow up date', today)
    await save()
    expect(await screen.findByText(/must be after today/)).toBeInTheDocument()
    type('Follow up date', addDays(addMonths(addDays(today, -3), 6), 1))
    await save()
    expect(await screen.findByText(/will not honour/)).toBeInTheDocument()
    expect(spy).not.toHaveBeenCalled()
    type('Follow up date', addDays(today, 10))
    await save()
    await waitFor(() => expect(done).toHaveBeenCalled())
    const c = (await repo.listCheques()).find((x) => x.id === 'fake-2')!
    expect([c.maturityDate, c.originalMaturityDate]).toEqual([addDays(today, 10), addDays(today, -3)])
  })

  it('Follow up with a new date takes a bounced cheque back to New', async () => {
    const before = (await repo.listCheques()).find((x) => x.id === 'fake-5')!
    await repo.updateCheque('fake-5', before.version, { agentId: 'agent-1' })
    const done = await open('followup', 'fake-5')
    expect(screen.getByText(/goes back to With agent/)).toBeInTheDocument()
    type('Follow up date', addDays(today, 10))
    await userEvent.click(screen.getByRole('button', { name: /Save follow up/ }))
    await waitFor(() => expect(done).toHaveBeenCalled())
    const c = (await repo.listCheques()).find((x) => x.id === 'fake-5')!
    expect([c.status, c.maturityDate]).toEqual(['with_agent', addDays(today, 10)])
    const e = (await repo.listEvents('fake-5'))[0]
    expect([e.kind, e.from, e.to]).toEqual(['postponed', 'bounced', 'with_agent'])
  })

  it('New follow up needs a date and a note and leaves the cheque bounced', async () => {
    const done = await open('refollow', 'fake-5')
    type('Follow up date', addDays(today, 5))
    await userEvent.click(screen.getByRole('button', { name: /Save follow up/ }))
    expect(await screen.findByText(/Write what was agreed/)).toBeInTheDocument()
    type('Note', 'Test promise')
    await userEvent.click(screen.getByRole('button', { name: /Save follow up/ }))
    await waitFor(() => expect(done).toHaveBeenCalled())
    const c = (await repo.listCheques()).find((x) => x.id === 'fake-5')!
    expect([c.status, c.nextActionDate]).toEqual(['bounced', addDays(today, 5)])
  })

  it('New cheque for the rest shows the remainder and refuses an amount that is not part of it', async () => {
    const spy = vi.spyOn(repo, 'partPaidNewCheque')
    const done = await open('newcheque', 'fake-5')
    await waitFor(() => expect(screen.getByTestId('rest-amount')).toHaveTextContent('Outstanding NPR 22,000'))
    const save = () => userEvent.click(screen.getByRole('button', { name: /Save new cheque/ }))
    type('New cheque number', 'NEW0001')
    type('New cheque date', addDays(today, 20))
    type('Amount paid now (NPR)', '22000')
    await save()
    expect(await screen.findByText(/must be less than/)).toBeInTheDocument()
    expect(spy).not.toHaveBeenCalled()
    type('Amount paid now (NPR)', '5000')
    await waitFor(() => expect(screen.getByTestId('rest-amount')).toHaveTextContent('NPR 17,000'))
    await save()
    await waitFor(() => expect(done).toHaveBeenCalled())
    const all = await repo.listCheques()
    expect(all.find((x) => x.id === 'fake-5')!.status).toBe('replaced')
    expect(all.find((x) => x.chequeNoNorm === 'NEW0001')!.amountPaisa).toBe(1700000n)
  })
})

import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useCallback, useEffect, useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import RemarksPanel from '../src/features/RemarksPanel'
import { eventFromRow, setRepo, type Cheque, type ChequeRepo } from '../src/data/chequeRepo'
import { todayKathmandu } from '../src/lib/bsdate'
import { AuthContext } from '../src/lib/auth'
import { makeFakeRepo } from './fakeRepo'

// fake-5: Test Hardware, NPR 22,000, bounced
const ID = 'fake-5'
let repo: ChequeRepo

const cheque = async () => (await repo.listCheques()).find((c) => c.id === ID)!
const pay = (rupees: number) =>
  repo.recordReceipt({ chequeId: ID, amountPaisa: BigInt(rupees) * 100n, method: 'cash', receivedOn: todayKathmandu(), note: 'first part' })

/** Reloads the cheque on every change, as the dashboard does. */
function Host() {
  const [c, setC] = useState<Cheque>()
  const load = useCallback(() => void cheque().then(setC), [])
  useEffect(load, [load])
  return c ? <RemarksPanel cheque={c} onChanged={load} /> : null
}

const open = (role: 'admin' | 'agent' = 'admin') =>
  render(
    <AuthContext.Provider value={{ session: null, role, loading: false, signOut: async () => {} }}>
      <Host />
    </AuthContext.Provider>,
  )

const history = () => screen.findByTestId('clearance-history')
const remaining = () => screen.getByTestId('clearance-remaining')

async function fix(amount?: string, reason = 'typed wrong') {
  await userEvent.click(await screen.findByRole('button', { name: 'Fix' }))
  const box = screen.getByLabelText('Correct amount (NPR)')
  if (amount !== undefined) {
    await userEvent.clear(box)
    await userEvent.type(box, amount)
  }
  if (reason) await userEvent.type(screen.getByLabelText('Reason'), reason)
}

describe('clearance history', () => {
  beforeEach(() => {
    repo = makeFakeRepo()
    setRepo(repo)
  })

  it('shows the payments with amounts and the remaining', async () => {
    await pay(10000)
    await repo.recordReceipt({ chequeId: ID, amountPaisa: 200000n, method: 'bank_transfer', receivedOn: todayKathmandu() })
    open()
    const h = await history()
    expect(screen.getByTestId('clearance-amount')).toHaveTextContent('NPR 22,000')
    expect(screen.getByTestId('clearance-paid')).toHaveTextContent('NPR 12,000')
    expect(remaining()).toHaveTextContent('NPR 10,000')
    const rows = within(h).getAllByTestId('payment')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent('+ NPR 10,000')
    expect(rows[0]).toHaveTextContent('Cash')
    expect(rows[0]).toHaveTextContent('Test User')
    expect(rows[0]).toHaveTextContent('first part')
    expect(rows[0]).toHaveTextContent('remaining NPR 12,000')
    expect(rows[1]).toHaveTextContent('Bank transfer')
    expect(rows[1]).toHaveTextContent('remaining NPR 10,000')
    expect(within(rows[0]).getByRole('img', { name: 'wallet' })).toBeInTheDocument()
    expect(within(rows[1]).getByRole('img', { name: 'bank' })).toBeInTheDocument()
  })

  it('adds nothing for a cheque with no payments', async () => {
    open()
    await screen.findByTestId('remarks-panel')
    await waitFor(() => expect(screen.queryByTestId('clearance-loading')).not.toBeInTheDocument())
    expect(screen.queryByTestId('clearance-history')).not.toBeInTheDocument()
  })

  it('shows an error with Retry when the payments cannot be loaded', async () => {
    await pay(10000)
    vi.spyOn(repo, 'listReceipts').mockRejectedValueOnce(new Error('network down'))
    open()
    expect(await screen.findByText('network down')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await history()).toBeInTheDocument()
  })

  it('admin corrects a wrong amount and the remaining updates', async () => {
    await pay(10000)
    open()
    await history()
    await fix()
    expect(screen.getByLabelText('Correct amount (NPR)')).toHaveValue('10000')
    await userEvent.clear(screen.getByLabelText('Correct amount (NPR)'))
    await userEvent.type(screen.getByLabelText('Correct amount (NPR)'), '1000')
    await userEvent.click(screen.getByRole('button', { name: 'Save correction' }))
    await waitFor(() => expect(remaining()).toHaveTextContent('NPR 21,000'))
    const [wrong, right] = screen.getAllByTestId('payment')
    expect(within(wrong).getByTestId('payment-amount')).toHaveClass('line-through')
    expect(within(wrong).getByTestId('reversal')).toHaveTextContent('- NPR 10,000')
    expect(within(wrong).getByRole('img', { name: 'rollback' })).toBeInTheDocument()
    expect(within(wrong).queryByRole('button', { name: 'Fix' })).not.toBeInTheDocument()
    expect(right).toHaveTextContent('+ NPR 1,000')
    expect(right).toHaveTextContent('typed wrong')
    // the reloaded version lets the new payment be fixed straight away
    await fix(undefined, 'again')
    await userEvent.click(screen.getByRole('button', { name: 'Remove payment' }))
    await waitFor(() => expect(remaining()).toHaveTextContent('NPR 22,000'))
  })

  it('admin removes a payment', async () => {
    await pay(22000)
    open()
    await history()
    expect(remaining()).toHaveTextContent('NPR 0')
    await fix()
    await userEvent.click(screen.getByRole('button', { name: 'Remove payment' }))
    await waitFor(() => expect(remaining()).toHaveTextContent('NPR 22,000'))
    expect((await cheque()).status).toBe('bounced')
  })

  it('needs a reason', async () => {
    await pay(10000)
    open()
    await history()
    await fix(undefined, '')
    await userEvent.click(screen.getByRole('button', { name: 'Remove payment' }))
    expect(await screen.findByText('Write why the payment is wrong')).toBeInTheDocument()
    expect(await repo.listReceipts(ID)).toHaveLength(1)
  })

  it.each(['22000.01', '0', '1.234', '-5'])('rejects the new amount %s without reversing anything', async (amount) => {
    await pay(10000)
    open()
    await history()
    await fix(amount)
    await userEvent.click(screen.getByRole('button', { name: 'Save correction' }))
    expect(await screen.findByTestId('fix-error')).toBeInTheDocument()
    expect(await repo.listReceipts(ID)).toHaveLength(1)
    expect(remaining()).toHaveTextContent('NPR 12,000')
  })

  it('says the old payment was removed when the new one cannot be saved', async () => {
    await pay(10000)
    open()
    await history()
    await fix('1000')
    vi.spyOn(repo, 'recordReceipt').mockRejectedValueOnce(new Error('receipts are only accepted on bounced cheques'))
    await userEvent.click(screen.getByRole('button', { name: 'Save correction' }))
    expect(await screen.findByTestId('correction-lost')).toHaveTextContent('The old payment was removed, but the new one was not saved')
    await waitFor(() => expect(remaining()).toHaveTextContent('NPR 22,000'))
  })

  it('agent sees no Fix button', async () => {
    await pay(10000)
    open('agent')
    await history()
    expect(screen.queryByRole('button', { name: 'Fix' })).not.toBeInTheDocument()
  })

  it('no Fix button on a replaced cheque', async () => {
    await pay(10000)
    await repo.replaceCheque(ID, (await cheque()).version, '999')
    open()
    await history()
    expect(remaining()).toHaveTextContent('NPR 0')
    expect(screen.queryByRole('button', { name: 'Fix' })).not.toBeInTheDocument()
  })
})

describe('reversal rules (fake mirrors migration 000019)', () => {
  beforeEach(() => {
    repo = makeFakeRepo()
    setRepo(repo)
  })

  it('refuses double reversals, reversing a reversal and deleting a paid cheque', async () => {
    await pay(10000)
    await pay(12000)
    expect((await cheque()).status).toBe('closed_full_cash')
    await expect(repo.deleteCheque(ID, (await cheque()).version)).rejects.toThrow('this cheque has payments')
    const [first, second] = await repo.listReceipts(ID)
    await expect(repo.reverseReceipt(second.id, 1, 'x')).rejects.toThrow('changed by someone else')
    await repo.reverseReceipt(second.id, (await cheque()).version, 'x')
    expect((await cheque()).status).toBe('partial_cash')
    const v = (await cheque()).version
    await expect(repo.reverseReceipt(second.id, v, 'x')).rejects.toThrow('already reversed')
    const reversal = (await repo.listReceipts(ID)).find((r) => r.reversesId === second.id)!
    await expect(repo.reverseReceipt(reversal.id, v, 'x')).rejects.toThrow('cannot be reversed')
    await repo.reverseReceipt(first.id, v, 'x')
    expect((await cheque()).status).toBe('bounced')
    await repo.deleteCheque(ID, (await cheque()).version)
  })

  it('refuses an agent', async () => {
    repo = makeFakeRepo('agent')
    await pay(10000)
    const [p] = await repo.listReceipts(ID)
    await expect(repo.reverseReceipt(p.id, 2, 'x')).rejects.toThrow('admin')
  })

  it('a reversal event is not read as cash received', () => {
    const e = eventFromRow(
      { id: 1, at: '2026-12-15T00:00:00Z', from_status: 'partial_cash', to_status: 'bounced', note: 'x', receipt_id: 'r', payload: { kind: 'receipt_reversed' } },
      'Office',
    )
    expect(e.kind).toBe('receipt_reversed')
  })
})

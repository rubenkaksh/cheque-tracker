import { describe, expect, it } from 'vitest'
import { todayKathmandu } from '../src/lib/bsdate'
import { makeFakeRepo } from './fakeRepo'

describe('atomic receipt correction', () => {
  it('reverses and replaces the payment on success', async () => {
    const repo = makeFakeRepo()
    await repo.recordReceipt({ chequeId: 'fake-4', amountPaisa: 100000n, method: 'cash', receivedOn: todayKathmandu() })
    const [payment] = await repo.listReceipts('fake-4')
    const cheque = (await repo.listCheques()).find((c) => c.id === 'fake-4')!
    await repo.correctReceipt(payment.id, cheque.version, 150000n, 'Correct amount')
    expect((await repo.listReceipts('fake-4')).map((r) => r.amountPaisa)).toEqual([100000n, -100000n, 150000n])
  })

  it('keeps the original payment when replacement is refused', async () => {
    const repo = makeFakeRepo()
    await repo.recordReceipt({ chequeId: 'fake-4', amountPaisa: 100000n, method: 'cash', receivedOn: todayKathmandu() })
    const [payment] = await repo.listReceipts('fake-4')
    const cheque = (await repo.listCheques()).find((c) => c.id === 'fake-4')!
    const beforeEvents = await repo.listEvents('fake-4')
    repo.recordReceipt = async () => { throw new Error('replacement refused') }
    await expect(repo.correctReceipt(payment.id, cheque.version, 150000n, 'Correct amount')).rejects.toThrow('replacement refused')
    expect(await repo.listReceipts('fake-4')).toEqual([payment])
    expect((await repo.listCheques()).find((c) => c.id === 'fake-4')).toEqual(cheque)
    expect(await repo.listEvents('fake-4')).toEqual(beforeEvents)
  })
})

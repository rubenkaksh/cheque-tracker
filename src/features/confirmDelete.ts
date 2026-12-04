import { Modal, message } from 'antd'
import { deleteCheque, listCheques, type Cheque } from '../data/chequeRepo'
import { formatNpr } from '../lib/money'

/** Admin soft delete with a confirm step; shared by the card tray and the month table. */
export function confirmDeleteCheque(c: Cheque, onDone: () => void) {
  Modal.confirm({
    title: 'Delete this cheque?',
    content: `${c.party} · ${c.bank} ${c.chequeNoNorm} · ${formatNpr(Number(c.amountPaisa))}. It disappears from every list; its history is kept.`,
    okText: 'Delete',
    okButtonProps: { danger: true },
    cancelText: 'Keep',
    async onOk() {
      try {
        await deleteCheque(c.id, c.version)
        message.success(`${c.party}: deleted`)
      } catch (e) {
        message.error(e instanceof Error ? e.message : 'Could not delete cheque')
      }
      onDone()
    },
  })
}

/**
 * Owner 2026-12-03: a bank or party may be deleted only while no cheque uses it.
 * With cheques: says how many and stops. The database refuses too (deleted cheques count there).
 */
export async function confirmDeleteUnused(opts: {
  kind: 'bank' | 'party'
  name: string
  /** What to do instead, shown when it is in use. */
  instead: string
  remove: () => Promise<void>
  onDone: () => void
}) {
  const { kind, name, instead, remove, onDone } = opts
  let used: number
  try {
    used = (await listCheques()).filter((c) => (kind === 'bank' ? c.bank : c.party) === name).length
  } catch (e) {
    message.error(e instanceof Error ? e.message : 'Could not check whether it is in use')
    return
  }
  if (used > 0) {
    Modal.info({
      title: `${name} cannot be deleted`,
      content: `${used} cheque${used === 1 ? ' uses' : 's use'} this ${kind}. ${instead}`,
      okText: 'OK',
    })
    return
  }
  Modal.confirm({
    title: `Delete ${name}?`,
    content: `No cheque uses this ${kind}. It is removed for good.`,
    okText: 'Delete',
    okButtonProps: { danger: true },
    cancelText: 'Keep',
    async onOk() {
      try {
        await remove()
        message.success(`${name}: deleted`)
      } catch (e) {
        message.error(e instanceof Error ? e.message : `Could not delete ${kind}`)
      }
      onDone()
    },
  })
}

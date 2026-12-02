import { Modal, message } from 'antd'
import { deleteCheque, type Cheque } from '../data/chequeRepo'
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

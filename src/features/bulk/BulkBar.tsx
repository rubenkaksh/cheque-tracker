import { useState, type ReactNode } from 'react'
import { Button, Modal } from 'antd'
import { DeleteOutlined, LoadingOutlined, RollbackOutlined, ShareAltOutlined, SwapOutlined, UserAddOutlined } from '@ant-design/icons'
import type { Cheque } from '../../data/chequeRepo'
import { useAuth } from '../../lib/auth'
import { formatNpr } from '../../lib/money'
import type { MoveSpec } from '../MoveHost'
import Popup from '../Popup'
import { countCheques, deleteOne, handOver, moveOne, totalPaisa } from './bulkActions'
import HandOverPanel from './HandOverPanel'
import SharePanel from './SharePanel'
import StatusPanel from './StatusPanel'
import type { Selection } from './useSelection'

type Dialog = { kind: 'share' | 'handover' | 'status'; cheques: Cheque[] }

/** Fixed to the bottom of the screen while selecting (the app's menu is at the top). */
export default function BulkBar({ selection, specFor }: { selection: Selection; specFor: (c: Cheque) => MoveSpec }) {
  const { role } = useAuth()
  const [dialog, setDialog] = useState<Dialog | null>(null)
  if (!selection.selecting) return null
  const { selected, busy } = selection
  const off = busy || selected.length === 0
  const isAdmin = role === 'admin'
  const open = (kind: Dialog['kind']) => setDialog({ kind, cheques: selected })
  const close = () => setDialog(null)

  function confirmDelete() {
    const cheques = selected
    Modal.confirm({
      title: `Delete ${countCheques(cheques.length)}?`,
      icon: <DeleteOutlined />,
      content: `${countCheques(cheques.length)} · Total ${formatNpr(Number(totalPaisa(cheques)))}. They disappear from every list; their history is kept.`,
      okText: 'Delete',
      okButtonProps: { danger: true, icon: <DeleteOutlined /> },
      cancelText: 'Keep',
      cancelButtonProps: { icon: <RollbackOutlined /> },
      onOk() {
        // not awaited: the box closes at once and the bar shows the progress
        void selection.run(cheques, (c) => c, deleteOne, 'deleted')
      },
    })
  }

  const action = (label: string, icon: ReactNode, onClick: () => void, danger = false) => (
    <Button
      icon={icon}
      danger={danger}
      disabled={off}
      onClick={onClick}
      className="!h-auto min-w-0 flex-1 flex-col !gap-1 !whitespace-normal !px-1 !py-1.5 !text-xs leading-4 sm:flex-none sm:flex-row sm:!px-4 sm:!text-sm"
    >
      {label}
    </Button>
  )

  return (
    <>
      {/* keeps the last cheque clear of the fixed bar */}
      <div aria-hidden className="h-36" />
      <div data-testid="bulk-bar" className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white px-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 shadow-card">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold" aria-live="polite">
            {busy && <LoadingOutlined aria-hidden />}
            <span>
              {selected.length} selected · Total <span className="font-mono">{formatNpr(Number(totalPaisa(selected)))}</span>
            </span>
          </div>
          <div className="flex gap-2">
            {action('Share', <ShareAltOutlined />, () => open('share'))}
            {isAdmin && action('Hand to agent', <UserAddOutlined />, () => open('handover'))}
            {action('Change status', <SwapOutlined />, () => open('status'))}
            {isAdmin && action('Delete', <DeleteOutlined />, confirmDelete, true)}
          </div>
        </div>
      </div>
      <Popup title="Share cheques" open={dialog?.kind === 'share'} onClose={close}>
        {dialog?.kind === 'share' && <SharePanel cheques={dialog.cheques} />}
      </Popup>
      <Popup title="Hand to agent" open={dialog?.kind === 'handover'} onClose={close}>
        {dialog?.kind === 'handover' && (
          <HandOverPanel
            cheques={dialog.cheques}
            specFor={specFor}
            onConfirm={(steps, agentId) => {
              close()
              void selection.run(steps, (s) => s.cheque, (s) => handOver(s, agentId), 'handed over')
            }}
          />
        )}
      </Popup>
      <Popup title="Change status" open={dialog?.kind === 'status'} onClose={close}>
        {dialog?.kind === 'status' && (
          <StatusPanel
            cheques={dialog.cheques}
            specFor={specFor}
            onConfirm={(to, opts, label) => {
              const cheques = dialog.cheques
              close()
              void selection.run(cheques, (c) => c, (c) => moveOne(c, to, specFor(c), opts), `moved to ${label}`)
            }}
          />
        )}
      </Popup>
    </>
  )
}

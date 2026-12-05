import type { ReactNode } from 'react'
import { BorderOutlined, CheckSquareFilled } from '@ant-design/icons'
import type { Cheque } from '../../data/chequeRepo'
import type { Selection } from './useSelection'

/** In select mode the card underneath is inert and a tap anywhere on it toggles the selection. */
export default function SelectableCard({ cheque, selection, children }: { cheque: Cheque; selection: Selection; children: ReactNode }) {
  const on = selection.has(cheque.id)
  return (
    <div className="relative grid min-w-0 grid-cols-1">
      <div className="grid min-w-0 grid-cols-1" inert={selection.selecting}>
        {children}
      </div>
      {selection.selecting && (
        <button
          type="button"
          role="checkbox"
          aria-checked={on}
          aria-label={`Select ${cheque.party} ${cheque.chequeNoNorm}`}
          data-testid="select-card"
          onClick={() => selection.toggle(cheque.id)}
          className={`absolute inset-0 z-20 flex cursor-pointer items-start justify-end rounded-md border-2 p-1.5 ${on ? 'border-green-700 bg-green-700/10' : 'border-transparent'}`}
        >
          <span className={`flex rounded bg-white p-1 text-xl leading-none shadow-card ${on ? 'text-green-700' : ''}`} aria-hidden>
            {on ? <CheckSquareFilled /> : <BorderOutlined />}
          </span>
        </button>
      )}
    </div>
  )
}

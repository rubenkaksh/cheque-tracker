import type { ReactNode } from 'react'
import { LoadingOutlined, UserOutlined, BankOutlined, DollarOutlined, NumberOutlined, CalendarOutlined, ClockCircleOutlined, EditOutlined } from '@ant-design/icons'
import { FIELD_LABEL, type FieldId } from './fields'

export interface SlotProps {
  field: FieldId
  /** Tappable (create page, or a card in edit mode). */
  editable: boolean
  /** The field being filled right now: glows; an inline editor replaces the display. */
  active: boolean
  error?: string
  saving?: boolean
  /** Inline editor shown while active (sheet fields pass none and keep their display). */
  editor?: ReactNode
  onActivate: () => void
  children: ReactNode
  className?: string
  /** The field is a box on the cheque (amount): its own border shows active / error, no second ring. */
  boxed?: boolean
}

/** One field written on the cheque. Tap to fill or edit it in place. */
export default function Slot({ field, editable, active, error, saving, editor, onActivate, children, className = '', boxed = false }: SlotProps) {
  const ring = boxed
    ? `rounded border-2 ${active ? 'border-green-2 bg-lime/30' : error ? 'border-dashed border-red/70 bg-soft-red/60' : 'border-ink/60'}`
    : active
      ? 'rounded ring-2 ring-green-2/70 bg-lime/30'
      : error
        ? 'rounded outline-1 outline-dashed outline-red/70 bg-soft-red/60'
        : ''
  const errorLine = error ? (
    <span
      role="alert"
      data-testid={`slot-error-${field}`}
      // Plain sans text, and a boxed field's message wraps under the box instead of widening it.
      className={`block font-sans text-[11px] font-medium normal-case not-italic tracking-normal text-red ${boxed ? 'max-w-[11rem] whitespace-normal text-right' : ''}`}
    >
      {error}
    </span>
  ) : null

  if (active && editor) {
    return (
      <div className={className}>
        <div data-testid={`slot-${field}`} data-active="true" className={`${ring} px-1`}>
          {editor}
          {!boxed && errorLine}
        </div>
        {boxed && errorLine}
      </div>
    )
  }
  if (!editable) return <div className={`${boxed ? ring : ''} ${className}`}>{children}</div>
  return (
    <div className={className}>
      <button
        type="button"
        data-testid={`slot-${field}`}
        data-active={active ? 'true' : undefined}
        aria-label={FIELD_LABEL[field]}
        // Taps here must not start the card's swipe / hold gestures.
        onPointerDown={(e) => e.stopPropagation()}
        onClick={onActivate}
        className={`w-full cursor-text px-1 text-left decoration-muted/50 decoration-dotted underline-offset-4 transition-shadow hover:underline ${ring}`}
      >
        {children}
        {saving && <LoadingOutlined className="ml-1 text-xs text-muted" aria-label="Saving" />}
      </button>
      {errorLine}
    </div>
  )
}

/** Muted placeholder for an empty field on a blank cheque. */
export function Blank({ field }: { field: FieldId }) {
  const icons = { party: <UserOutlined />, bank: <BankOutlined />, amount: <DollarOutlined />, chequeNo: <NumberOutlined />,
    receivedDate: <CalendarOutlined />, maturityDate: <ClockCircleOutlined />, agent: <UserOutlined />, note: <EditOutlined /> }
  return <span className="italic text-muted/70"><span aria-hidden className="mr-1.5">{icons[field]}</span>{FIELD_LABEL[field]}</span>
}

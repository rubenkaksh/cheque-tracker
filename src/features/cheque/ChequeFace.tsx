import type { ReactNode } from 'react'
import { formatAdAsBs, formatAdAsBsLong, formatBsAd } from '../../lib/bsdate'
import type { BankKind } from '../../data/chequeRepo'
import BankBanner from './BankBanner'
import { Blank } from './Slot'
import type { FieldId } from './fields'

export interface FaceValues {
  bank?: string
  bankColor?: string | null
  bankKind?: BankKind | null
  party?: string
  /** Already formatted, e.g. "Rs 1,250.00". */
  amountText?: string
  /** Part-paid, read-only card only: the amount box shows what is left, the face moves under it. */
  partPaid?: { remainingText: string; paidText: string }
  chequeNo?: string
  receivedDate?: string
  maturityDate?: string
  agent?: string
  note?: string
}

interface Props {
  v: FaceValues
  /** Wraps each field's display (identity on a read-only card). */
  /** `boxed`: the field is a bordered box (amount); the wrapper draws that border once. */
  slot?: (field: FieldId, display: ReactNode, boxed?: boolean) => ReactNode
  /** Show field names on empty fields (blank cheque on the create page). */
  blanks?: boolean
  /** Small things under the bank name: overdue / matured tags. */
  flags?: ReactNode
  statusTag?: ReactNode
  /** Text when there is no agent (read-only card). */
  custodyFallback?: string
  /** Read-only card: who holds the cheque now. Replaces the agent line when set. */
  custody?: ReactNode
  /** Rows between the cheque number and the remark (follow-up). */
  extra?: ReactNode
  footerRight?: ReactNode
  /** Right side of the top row, before the received date (edit Done chip). */
  corner?: ReactNode
  /** The party field is being typed: its Slot ring is the only line, so the dotted pay-line is hidden. */
  partyActive?: boolean
}

const id = (_f: FieldId, d: ReactNode) => d

/**
 * The cheque as paper: bank name on a banner shrink-wrapped to it (bank colour), above the date, received date in a hand font,
 * Party line, custody + amount box, MICR number, remark, maturity footer. Shared by the dashboard card
 * (read and inline edit) and the create page.
 */
export default function ChequeFace({ v, slot = id, blanks = false, flags, statusTag, custodyFallback, custody, extra, footerRight, corner, partyActive = false }: Props) {
  const b = (f: FieldId, filled: unknown, node: ReactNode) => (filled ? node : blanks ? <Blank field={f} /> : null)

  return (
    <>
      <div className="flex items-start justify-between gap-2 pl-1">
        <div className="min-w-0">
          {slot(
            'bank',
            // Banner shrink-wrapped to the name, in the bank's colour; wraps rather than clips.
            v.bank ? (
              <BankBanner name={v.bank} color={v.bankColor} kind={v.bankKind} testId="bank-name" />
            ) : blanks ? (
              <span
                data-testid="bank-name"
                className="inline-block py-0.5 font-display text-[13px] font-extrabold uppercase tracking-[0.12em]"
              >
                <Blank field="bank" />
              </span>
            ) : null,
          )}
        </div>
        {corner}
      </div>

      <div className="mt-1 flex items-start justify-between gap-2 pl-1">
        <div className="min-w-0 flex-1 pt-0.5">{flags}</div>
        <div className="shrink-0 text-right" data-testid="received-date">
          {slot(
            'receivedDate',
            v.receivedDate ? (
              <>
                <span className="block font-hand text-xl leading-tight text-ink" title={formatBsAd(v.receivedDate)}>
                  {formatAdAsBsLong(v.receivedDate)}
                </span>
                <span className="block font-mono text-[11px] text-muted">received · {formatAdAsBs(v.receivedDate)}</span>
              </>
            ) : (
              b('receivedDate', false, null)
            ),
          )}
        </div>
      </div>

      <div className="mt-3 flex items-baseline gap-2 pl-1 text-sm">
        <span className="text-muted">Party</span>
        <div data-testid="pay-line" className={`min-w-0 flex-1 font-medium ${partyActive ? '' : 'border-b border-dotted border-muted/60'}`}>
          {slot('party', <span data-testid="party-name">{b('party', v.party, v.party)}</span>)}
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between gap-2 pl-1">
        <div className="min-w-0 flex-1 text-xs text-muted" data-testid="custody">
          {slot('agent', custody !== undefined && slot === id && !blanks ? custody : v.agent ? `Brought by ${v.agent}` : blanks || slot !== id ? <Blank field="agent" /> : (custodyFallback ?? ' '))}
        </div>
        <div className="shrink-0 font-mono text-base font-bold">
          {slot === id ? (
            v.partPaid ? (
              <div className="rounded border-2 border-green bg-soft-green px-2 py-1 text-right">
                <span className="block font-sans text-[11px] font-semibold text-green">Remaining</span>
                <span className="block text-lg">{v.partPaid.remainingText}</span>
              </div>
            ) : (
              <div className="rounded border-2 border-ink/60 px-2 py-1">{v.amountText}</div>
            )
          ) : (
            slot('amount', <span className="block px-1 py-1">{b('amount', v.amountText, v.amountText)}</span>, true)
          )}
        </div>
      </div>

      {slot === id && v.partPaid && (
        <div className="mt-1 text-right text-xs text-muted">{`Cheque ${v.amountText} · paid ${v.partPaid.paidText}`}</div>
      )}

      <div className="mt-3 flex items-center justify-between gap-2 pl-1">
        <div className="min-w-0">
          {slot(
            'chequeNo',
            <span className="font-mono text-sm tracking-[0.25em] text-ink">
              {v.chequeNo ? `⑈${v.chequeNo}⑈` : b('chequeNo', false, null)}
            </span>,
          )}
        </div>
        {statusTag}
      </div>

      {extra}

      {(v.note || blanks || slot !== id) && (
        <div data-testid="card-remark" className="mt-2 pl-1 text-xs italic text-muted">
          {slot('note', v.note ? <span className="line-clamp-2">“{v.note}”</span> : <Blank field="note" />)}
        </div>
      )}

      <div
        data-testid="maturity"
        className="-mx-3 -mb-3 mt-3 flex items-center justify-between gap-2 border-t border-line bg-paper px-4 py-1.5 font-mono text-[11px] text-muted"
      >
        {slot('maturityDate', <span>{v.maturityDate ? `Matures ${formatAdAsBs(v.maturityDate)}` : <Blank field="maturityDate" />}</span>)}
        {footerRight}
      </div>
    </>
  )
}

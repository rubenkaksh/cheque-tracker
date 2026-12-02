import type { ReactNode } from 'react'
import type { Agent, Bank, BankKind, Party } from '../../data/chequeRepo'
import { formatNpr, toPaisa } from '../../lib/money'
import ChequeFace from './ChequeFace'
import { AgentSheet, BankSheet, DateSheet } from './FieldSheet'
import InlineEditor from './InlineEditor'
import Slot from './Slot'
import { SHEET_FIELDS, type Draft, type FieldId } from './fields'

/** "1250.5" -> "NPR 1,250.50"; anything unparsable is shown as typed. */
export function amountText(amount: string): string | undefined {
  if (!amount.trim()) return undefined
  try {
    return formatNpr(toPaisa(amount))
  } catch {
    return amount
  }
}

export interface ChequeEditorProps {
  draft: Draft
  banks: Bank[]
  agents: Agent[]
  parties: Party[]
  /** Field being filled now (null: none). */
  active: FieldId | null
  onActivate: (f: FieldId | null) => void
  /** A field was set. `advance`: Enter / Next / a sheet pick, so the caller may move on. */
  onCommit: (field: FieldId, patch: Partial<Draft>, advance: boolean) => void
  errors?: Partial<Record<FieldId, string>>
  saving?: FieldId | null
  /** Fields shown but not tappable (an agent's own agent field). */
  locked?: ReadonlySet<FieldId>
  canAddBank: boolean
  canAddAgent: boolean
  onBankAdded: (b: Bank) => void
  onAgentAdded: (a: Agent) => void
  /** Bank/agent display names when the lists are not loaded yet (edit mode). */
  fallback?: { bank?: string; bankColor?: string | null; bankKind?: BankKind | null; agent?: string }
  blanks?: boolean
  flags?: ReactNode
  statusTag?: ReactNode
  extra?: ReactNode
  footerRight?: ReactNode
  corner?: ReactNode
}

/** The cheque face with every field tappable: text fields type in place, the rest open a sheet. */
export default function ChequeEditor(p: ChequeEditorProps) {
  const { draft: d, active, errors = {}, locked = new Set() } = p
  const bank = p.banks.find((b) => b.id === d.bankId)
  const agent = p.agents.find((a) => a.id === d.agentId)
  const close = () => p.onActivate(null)

  const slot = (f: FieldId, display: ReactNode, boxed?: boolean) => {
    const isText = !SHEET_FIELDS.has(f)
    const editor =
      active === f && isText ? (
        <InlineEditor
          key={f}
          field={f as 'party' | 'amount' | 'chequeNo' | 'note'}
          initial={String(d[f as 'party' | 'amount' | 'chequeNo' | 'note'] ?? '')}
          parties={p.parties}
          onCommit={(v, advance) => p.onCommit(f, { [f]: f === 'note' ? v : v.trim() }, advance)}
          onCancel={close}
        />
      ) : undefined
    return (
      <Slot
        field={f}
        editable={!locked.has(f)}
        active={active === f}
        error={errors[f]}
        saving={p.saving === f}
        editor={editor}
        onActivate={() => p.onActivate(f)}
        boxed={boxed}
      >
        {display}
      </Slot>
    )
  }

  return (
    <>
      <ChequeFace
        v={{
          bank: bank?.name ?? (d.bankId ? p.fallback?.bank : undefined),
          bankColor: bank ? bank.color : p.fallback?.bankColor,
          bankKind: bank ? bank.kind : p.fallback?.bankKind,
          party: d.party || undefined,
          amountText: amountText(d.amount),
          chequeNo: d.chequeNo || undefined,
          receivedDate: d.receivedDate,
          maturityDate: d.maturityDate,
          agent: agent?.name ?? (d.agentId ? p.fallback?.agent : undefined),
          note: d.note || undefined,
        }}
        slot={slot}
        blanks={p.blanks}
        flags={p.flags}
        statusTag={p.statusTag}
        extra={p.extra}
        footerRight={p.footerRight}
        corner={p.corner}
        partyActive={active === 'party'}
      />
      <BankSheet
        open={active === 'bank'}
        onClose={close}
        banks={p.banks}
        value={d.bankId}
        canAdd={p.canAddBank}
        onPick={(id) => p.onCommit('bank', { bankId: id }, true)}
        onBankAdded={p.onBankAdded}
      />
      <AgentSheet
        open={active === 'agent'}
        onClose={close}
        agents={p.agents}
        value={d.agentId}
        canAdd={p.canAddAgent}
        onPick={(id) => p.onCommit('agent', { agentId: id ?? undefined }, true)}
        onAgentAdded={p.onAgentAdded}
      />
      {(['receivedDate', 'maturityDate'] as const).map((f) => (
        <DateSheet
          key={f}
          field={f}
          open={active === f}
          onClose={close}
          value={d[f]}
          receivedDate={d.receivedDate}
          onPick={(ad) => p.onCommit(f, { [f]: ad }, true)}
        />
      ))}
    </>
  )
}

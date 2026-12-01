import { useRef, useState } from 'react'
import { AutoComplete, Input } from 'antd'
import type { Party } from '../../data/chequeRepo'
import { FIELD_LABEL, type FieldId } from './fields'

interface Props {
  field: Extract<FieldId, 'party' | 'amount' | 'chequeNo' | 'note'>
  initial: string
  parties?: Party[]
  /** Enter or tapping away. `advance` is true for Enter / keyboard Next. */
  onCommit: (value: string, advance: boolean) => void
  onCancel: () => void
}

/** Blurs this soon after opening come from a closing sheet's focus trap, not the user. */
export const BLUR_GRACE_MS = 600

/** A text field typed straight onto the cheque. Enter / Next saves and moves on, Esc cancels. */
export default function InlineEditor({ field, initial, parties = [], onCommit, onCancel }: Props) {
  const [value, setValue] = useState(initial)
  const done = useRef(false)
  const mountedAt = useRef(Date.now())
  const label = FIELD_LABEL[field]

  function finish(advance: boolean) {
    if (done.current) return
    done.current = true
    onCommit(value, advance)
  }
  function cancel() {
    if (done.current) return
    done.current = true
    onCancel()
  }
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      cancel()
    } else if (e.key === 'Enter' && !(field === 'note' && e.shiftKey)) {
      e.preventDefault()
      finish(true)
    }
  }
  const common = {
    autoFocus: true,
    'aria-label': label,
    placeholder: label,
    enterKeyHint: 'next' as const,
    onKeyDown: keys,
    onBlur: (e: React.FocusEvent<HTMLElement>) => {
      // A sheet that just closed (bank, date, agent) still traps focus while it animates out and
      // pulls it off this freshly opened field. That is not the user tapping away: take focus back.
      const to = e.relatedTarget as HTMLElement | null
      if (Date.now() - mountedAt.current < BLUR_GRACE_MS && to?.closest('.ant-drawer, .ant-modal-wrap, .ant-modal-root')) {
        const el = e.target
        setTimeout(() => el.isConnected && !done.current && el.focus(), 50)
        return
      }
      finish(false)
    },
    onPointerDown: (e: React.PointerEvent) => e.stopPropagation(),
  }
  // The slot draws the one ring; the input itself has no border, focus shadow or outline.
  const bare = '!border-0 !bg-transparent !shadow-none !outline-none'

  if (field === 'party') {
    const q = value.trim().toLowerCase()
    const known = parties.some((p) => p.name.trim().toLowerCase() === q)
    return (
      <AutoComplete
        className="!w-full !outline-none"
        // antd wraps the input in its own outlined selector (border + focus outline): that was the second border (T452)
        variant="borderless"
        // Enter saves what was typed; a suggestion is taken only by tapping it.
        defaultActiveFirstOption={false}
        value={value}
        onChange={setValue}
        options={[
          ...parties.filter((p) => !q || p.name.toLowerCase().includes(q)).slice(0, 8).map((p) => ({ value: p.name })),
          ...(q && !known ? [{ value: value.trim(), label: `+ Add "${value.trim()}"` }] : []),
        ]}
        // Picking a suggestion saves it and moves on, like Enter.
        onSelect={(v: string) => {
          setValue(v)
          if (!done.current) {
            done.current = true
            onCommit(v, true)
          }
        }}
      >
        <Input {...common} size="small" variant="borderless" className={`!px-0 font-medium ${bare}`} />
      </AutoComplete>
    )
  }
  if (field === 'note') {
    return (
      <Input.TextArea
        {...common}
        autoSize={{ minRows: 1, maxRows: 4 }}
        maxLength={500}
        variant="borderless"
        className={`!px-0 !text-xs italic ${bare}`}
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
    )
  }
  return (
    <Input
      {...common}
      size="small"
      variant="borderless"
      inputMode={field === 'amount' ? 'decimal' : 'text'}
      autoCapitalize={field === 'chequeNo' ? 'characters' : undefined}
      className={`!px-0 font-mono ${bare} ${field === 'amount' ? '!w-32 text-base font-bold' : 'tracking-[0.2em]'}`}
      value={value}
      onChange={(e) => setValue(e.target.value)}
    />
  )
}

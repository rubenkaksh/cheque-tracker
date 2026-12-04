import { Slider } from 'antd'
import { formatNpr } from '../lib/money'

/**
 * Two-handle slider over 0 .. the largest cheque, beside the Min / Max inputs (owner 2026-12-03).
 * A handle resting at an end means "no bound" and clears that input.
 */
export default function AmountSlider({
  maxPaisa,
  min,
  max,
  onChange,
}: {
  maxPaisa: bigint
  min: bigint | null
  max: bigint | null
  /** Rupees as the inputs hold them; '' = no bound. */
  onChange: (min: string, max: string) => void
}) {
  const largest = Math.ceil(Number(maxPaisa) / 100)
  if (largest <= 0) return null
  // about 100-1000 stops whatever the size of the largest cheque
  const step = Math.max(1, 10 ** (Math.floor(Math.log10(largest)) - 2))
  const top = Math.ceil(largest / step) * step
  const rupees = (p: bigint | null, none: number) => (p === null ? none : Math.min(top, Math.max(0, Number(p) / 100)))
  return (
    <div className="px-2">
      <Slider
        range
        min={0}
        max={top}
        step={step}
        value={[rupees(min, 0), rupees(max, top)]}
        onChange={([lo, hi]) => onChange(lo <= 0 ? '' : String(lo), hi >= top ? '' : String(hi))}
        tooltip={{ formatter: (v) => formatNpr((v ?? 0) * 100) }}
        ariaLabelForHandle={['Lowest amount handle', 'Highest amount handle']}
      />
      <div className="-mt-1 flex justify-between font-mono text-[11px] text-muted">
        <span>{formatNpr(0)}</span>
        <span>{formatNpr(top * 100)}</span>
      </div>
    </div>
  )
}

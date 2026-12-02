import type { BankKind } from '../../data/chequeRepo'
import { bankColor } from '../../lib/bankColors'
import BankKindIcon from './BankKindIcon'

/**
 * Bank name on a banner shrink-wrapped to it, in the bank's colour: square left side, right edge slanted.
 * The slant is a clip-path; extra right padding keeps the text clear of it. Long names wrap, never clip.
 */
export default function BankBanner({
  name,
  color,
  kind,
  small = false,
  testId,
}: {
  name: string
  color?: string | null
  /** Picks the icon before the name; null / missing shows the bank icon. */
  kind?: BankKind | null
  /** Token header size (dashboard hold wheel, new-cheque token). */
  small?: boolean
  testId?: string
}) {
  return (
    <span
      data-testid={testId}
      className={`inline-block max-w-full align-top font-display font-extrabold uppercase text-white [overflow-wrap:anywhere] ${
        small ? 'py-0.5 pl-1.5 pr-[1.1em] text-[11px] leading-tight tracking-[0.1em]' : 'py-0.5 pl-2 pr-[1.3em] text-[13px] leading-snug tracking-[0.12em]'
      }`}
      style={{
        background: bankColor(name, color),
        // slant ~0.6em: top edge full width, bottom edge pulled in
        clipPath: 'polygon(0 0, 100% 0, calc(100% - 0.6em) 100%, 0 100%)',
      }}
    >
      <BankKindIcon kind={kind} className={`mr-[0.4em] h-[1.15em] w-[1.15em] align-[-0.2em]`} />
      {name}
    </span>
  )
}

import bankSvg from '../../assets/icons/bank.svg?raw'
import saccosSvg from '../../assets/icons/saccos.svg?raw'
import type { CSSProperties } from 'react'
import type { BankKind } from '../../data/chequeRepo'

/** Bank / SACCOS mark before a bank name. Strokes use currentColor, so it takes the colour of the text beside it. A missing kind counts as a bank. */
export default function BankKindIcon({ kind, className = '', style }: { kind?: BankKind | null; className?: string; style?: CSSProperties }) {
  const saccos = kind === 'saccos'
  return (
    <span
      role="img"
      aria-label={saccos ? 'SACCOS' : 'Bank'}
      data-testid="bank-kind-icon"
      style={style}
      data-kind={saccos ? 'saccos' : 'bank'}
      className={`inline-block shrink-0 [&>svg]:block [&>svg]:h-full [&>svg]:w-full ${className}`}
      dangerouslySetInnerHTML={{ __html: saccos ? saccosSvg : bankSvg }}
    />
  )
}

/**
 * Per-bank colours. Must match public.bank_palette() in
 * supabase/migrations/20261129000011_bank_color.sql. Every colour reads as text on the
 * cheque paper (#fbf8ee) at >= 4.5:1 (tests/bankColors.test.ts).
 */
export const BANK_PALETTE = [
  '#174d3c',
  '#1f5f8b',
  '#8a3b2e',
  '#6b3fa0',
  '#8a5a00',
  '#0f6a6a',
  '#a3325c',
  '#3f5a1c',
  '#454c9a',
  '#7a4a2a',
  '#8b2f7a',
  '#9c4400',
] as const

/** The stored colour, or a stable palette pick from the name when none is stored. */
export function bankColor(name: string, color?: string | null): string {
  if (color && /^#[0-9a-f]{6}$/i.test(color)) return color.toLowerCase()
  let h = 0
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return BANK_PALETTE[h % BANK_PALETTE.length]
}

/** Least-used palette colour (ties in palette order), same rule as public.next_bank_color(). */
export function nextBankColor(used: (string | null | undefined)[]): string {
  const counts = BANK_PALETTE.map((c) => used.filter((u) => u?.toLowerCase() === c).length)
  const min = Math.min(...counts)
  return BANK_PALETTE[counts.indexOf(min)]
}

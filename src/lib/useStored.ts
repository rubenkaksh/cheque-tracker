import { useState } from 'react'

/** A small per-device preference. The key may change between renders (one choice per tab). */
export function useStored<T extends string>(key: string, allowed: readonly T[], fallback: T): [T, (v: T) => void] {
  const [chosen, setChosen] = useState<Record<string, T>>({})
  const value = chosen[key] ?? read(key, allowed) ?? fallback
  const set = (v: T) => {
    setChosen((cur) => ({ ...cur, [key]: v }))
    try {
      localStorage.setItem(key, v)
    } catch {
      // storage unavailable (private mode, quota): keep the in-memory choice only
    }
  }
  return [value, set]
}

function read<T extends string>(key: string, allowed: readonly T[]): T | undefined {
  try {
    const v = localStorage.getItem(key) as T | null
    return v !== null && allowed.includes(v) ? v : undefined
  } catch {
    return undefined
  }
}

/** Owner 2026-12-03: one "Hide paid in full" choice for the This month and All views, dashboard and agents. */
export function useHidePaid(): [boolean, (on: boolean) => void] {
  const [v, set] = useStored('ct.hidePaid', ['on', 'off'] as const, 'off')
  return [v === 'on', (on) => set(on ? 'on' : 'off')]
}

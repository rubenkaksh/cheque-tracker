import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Tag } from 'antd'
import type { ChequeStatus } from '../data/transitions'
import { animateSpring, SPRINGS, THROW, VelocityTracker } from '../lib/spring'
import { useAuth } from '../lib/auth'
import { lookOf, type MenuKey } from './menu'

interface Props<K extends MenuKey> {
  /** Statuses and actions to offer, in order: the first ones sit above the cheque. */
  options: K[]
  /** The statuses a multi-hop move passes through, shown under the target as "via" with their icons. */
  via?: Partial<Record<MenuKey, ChequeStatus[]>>
  /** Where the press happened (viewport px); null centres the menu. */
  origin: { x: number; y: number } | null
  /** True when the finger that long-pressed is still down and keeps dragging. */
  dragFromStart: boolean
  /** The small cheque the user throws. */
  token: ReactNode
  onPick: (key: K) => void
  onClose: () => void
}

const GAP = 12
/** Widest chip; on a phone the two columns share the screen instead. */
const CHIP_W = 236
/** Screen margin around the menu, and the strip kept free for the hint line below it. */
const EDGE = 12
const FOOT = 72
/** A drag shorter than this aims at nothing. */
const MIN_DRAG = 28
/** A short flick has to travel this far before its speed counts as a throw. */
const MIN_FLING_DIST = 48
/** A slow drop counts when the cheque is let go this close to a status. */
const DROP_SLACK = 24
/** How far a flick is followed along its direction. */
const FLICK_REACH = 420

type Pt = { x: number; y: number }

/**
 * Status switcher around the cheque: statuses sit in spaced rows above and below it (two columns; four on
 * a short wide screen), so no two ever overlap on phone or desktop. Drag the cheque onto a status, or flick
 * it toward one; a miss springs back home. Final statuses (closed, replaced, ...) ask for a confirm tap
 * first. Tapping a status also picks it.
 */
export default function StatusWheel<K extends MenuKey>({ options, via, origin, dragFromStart, token, onPick, onClose }: Props<K>) {
  const { role } = useAuth()
  const look = (k: MenuKey) => lookOf(k, role)
  const [offset, setOffset] = useState<Pt>({ x: 0, y: 0 })
  const [aim, setAim] = useState<number | null>(null)
  const [shown, setShown] = useState(false)
  const dragging = useRef(dragFromStart)
  const start = useRef<Pt | null>(null)
  const startOffset = useRef<Pt>({ x: 0, y: 0 })
  const offsetRef = useRef<Pt>({ x: 0, y: 0 })
  const tracker = useRef(new VelocityTracker())
  const cancelAnim = useRef<() => void>(() => {})
  const busy = useRef(false)
  const pointerId = useRef<number | null>(null)
  const chips = useRef<(HTMLButtonElement | null)[]>([])
  const block = useRef<HTMLDivElement | null>(null)
  const slot = useRef<HTMLDivElement | null>(null)
  /** Top-left of the menu once measured; null until then (it renders centred). */
  const [place, setPlace] = useState<Pt | null>(null)
  const [confirm, setConfirm] = useState<number | null>(null)
  // latest props for window listeners attached once
  const optionsRef = useRef(options)
  const onPickRef = useRef(onPick)
  const onCloseRef = useRef(onClose)
  optionsRef.current = options
  onPickRef.current = onPick
  onCloseRef.current = onClose

  const vw = typeof window === 'undefined' ? 400 : window.innerWidth
  const vh = typeof window === 'undefined' ? 800 : window.innerHeight
  const n = options.length
  const cols = vh < 540 && vw >= 640 ? 4 : 2
  const topCount = n <= 2 ? Math.min(n, 1) : Math.min(n, Math.max(cols, cols * Math.round(n / (2 * cols))))
  const width = Math.min(vw - 2 * EDGE, cols * CHIP_W + (cols - 1) * GAP)

  /** Chip boxes relative to the resting cheque's centre. */
  function boxes() {
    const home = slot.current!.getBoundingClientRect()
    const hx = home.left + home.width / 2
    const hy = home.top + home.height / 2
    return optionsRef.current.map((_, i) => {
      const r = chips.current[i]!.getBoundingClientRect()
      return { l: r.left - hx, r: r.right - hx, t: r.top - hy, b: r.bottom - hy }
    })
  }

  /** The status within `slack` px of the point, or null (also when two are equally near). */
  function chipAt(pt: Pt, slack: number): number | null {
    const near = boxes()
      .map((b, i) => ({ i, d: Math.hypot(Math.max(b.l - pt.x, 0, pt.x - b.r), Math.max(b.t - pt.y, 0, pt.y - b.b)) }))
      .sort((a, b) => a.d - b.d)
    if (!near.length || near[0].d > slack) return null
    if (near[1] && near[0].d > 0 && near[1].d - near[0].d < 4) return null
    return near[0].i
  }

  /** First status a flick from `from` runs into, following its direction. */
  function flickedAt(from: Pt, v: Pt): number | null {
    const speed = Math.hypot(v.x, v.y)
    if (speed < 1) return null
    for (let d = 0; d <= FLICK_REACH; d += 8) {
      const i = chipAt({ x: from.x + (v.x / speed) * d, y: from.y + (v.y / speed) * d }, 4)
      if (i !== null) return i
    }
    return null
  }

  function setOff(p: Pt) {
    offsetRef.current = p
    setOffset(p)
  }

  // centre the resting cheque on the press point, kept fully on screen
  useLayoutEffect(() => {
    const el = block.current
    const home = slot.current
    if (!el || !home) return
    const w = el.offsetWidth
    const h = el.offsetHeight
    const cx = origin?.x ?? vw / 2
    const cy = origin?.y ?? (vh - FOOT) / 2
    setPlace({
      x: clamp(cx - w / 2, EDGE, Math.max(EDGE, vw - w - EDGE)),
      y: clamp(cy - (home.offsetTop + home.offsetHeight / 2), EDGE, Math.max(EDGE, vh - h - FOOT)),
    })
  }, [origin?.x, origin?.y, vw, vh, n])

  useLayoutEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    const id = requestAnimationFrame(() => setShown(true))
    chips.current[0]?.focus({ preventScroll: true })
    return () => {
      cancelAnimationFrame(id)
      busy.current = false
      opener?.focus?.({ preventScroll: true })
    }
  }, [])

  /** Final statuses get a confirm tap; the rest are picked at once. */
  function choose(i: number) {
    const s = optionsRef.current[i]
    if (look(s).final) {
      busy.current = true
      setAim(i)
      setConfirm(i)
    } else onPickRef.current(s)
  }

  function cancelConfirm() {
    setConfirm(null)
    busy.current = false
    springHome({ x: 0, y: 0 })
  }

  function flyTo(i: number, speed: number) {
    busy.current = true
    const from = offsetRef.current
    const b = boxes()[i]
    const to = { x: (b.l + b.r) / 2, y: (b.t + b.b) / 2 }
    const span = Math.max(1, Math.hypot(to.x - from.x, to.y - from.y))
    setAim(i)
    cancelAnim.current = animateSpring(
      SPRINGS.fly,
      Math.min(12, speed / span),
      (t) => setOff({ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t }),
      () => choose(i),
    )
  }

  function springHome(v: Pt) {
    const from = offsetRef.current
    const dist = Math.hypot(from.x, from.y)
    const vt = dist < 1 ? 0 : -(v.x * from.x + v.y * from.y) / (dist * dist)
    setAim(null)
    cancelAnim.current = animateSpring(SPRINGS.bouncy, vt, (t) =>
      setOff({ x: from.x * (1 - t), y: from.y * (1 - t) }),
    )
  }

  useLayoutEffect(() => {
    function move(e: PointerEvent) {
      if (!dragging.current || busy.current) return
      if (pointerId.current === null) {
        // long-press finger: released before the wheel listened? then stop
        if (e.buttons === 0) {
          dragging.current = false
          return
        }
        pointerId.current = e.pointerId
      }
      if (e.pointerId !== pointerId.current) return
      if (!start.current) {
        start.current = { x: e.clientX, y: e.clientY }
        startOffset.current = offsetRef.current
      }
      const p = {
        x: startOffset.current.x + e.clientX - start.current.x,
        y: startOffset.current.y + e.clientY - start.current.y,
      }
      tracker.current.add(e.clientX, e.clientY)
      setOff(p)
      setAim(Math.hypot(p.x, p.y) > MIN_DRAG ? chipAt(p, DROP_SLACK) : null)
    }
    function up(e: PointerEvent) {
      if (!dragging.current || busy.current) return
      if (pointerId.current !== null && e.pointerId !== pointerId.current) return
      dragging.current = false
      pointerId.current = null
      start.current = null
      const p = offsetRef.current
      const { vx, vy } = tracker.current.get()
      tracker.current.reset()
      const dist = Math.hypot(p.x, p.y)
      const speed = Math.hypot(vx, vy)
      // velocity counts only when it points the way the card is already going
      const along = dist < 1 ? speed : (vx * p.x + vy * p.y) / dist
      const flung = along > THROW.flingSpeed && dist >= MIN_FLING_DIST
      if (n > 0 && dist > MIN_DRAG) {
        const i = flung ? flickedAt(p, { x: vx, y: vy }) : chipAt(p, DROP_SLACK)
        if (i !== null) return flyTo(i, speed)
      }
      springHome({ x: vx, y: vy })
    }
    function cancel(e: PointerEvent) {
      if (!dragging.current) return
      if (pointerId.current !== null && e.pointerId !== pointerId.current) return
      dragging.current = false
      pointerId.current = null
      start.current = null
      tracker.current.reset()
      if (!busy.current) springHome({ x: 0, y: 0 })
    }
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape') onCloseRef.current()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('keydown', key)
      cancelAnim.current()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [n])

  const chip = (s: MenuKey, i: number) => {
    const on = aim === i
    const { label, icon, color } = look(s)
    const steps = via?.[s] ?? []
    return (
      <button
        key={s}
        type="button"
        role="menuitem"
        aria-label={steps.length ? `${label}, via ${steps.map((v) => look(v).label).join(' → ')}` : label}
        ref={(el) => {
          chips.current[i] = el
        }}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={() => !busy.current && choose(i)}
        className={`pointer-events-auto relative z-10 flex rounded-2xl transition-transform duration-150 ${on ? 'scale-105' : ''}`}
        style={{ width: (width - (cols - 1) * GAP) / cols }}
      >
        <Tag
          color={color}
          className={`!m-0 !flex !min-h-14 !w-full !flex-col !items-center !justify-center !whitespace-normal !rounded-2xl !px-2 !py-2 !text-center shadow-card ${on ? '!ring-4 !ring-white' : ''}`}
        >
          <span className="flex items-center gap-1.5 text-[13px] font-semibold leading-tight">
            {icon}
            {label}
          </span>
          {steps.length > 0 && (
            <span className="mt-1 flex flex-wrap items-center justify-center gap-x-1 text-[11px] font-normal leading-snug opacity-80">
              via
              {steps.map((step, k) => (
                <span key={step} className="inline-flex items-center gap-0.5 whitespace-nowrap">
                  {k > 0 && <span className="mr-0.5">→</span>}
                  {look(step).icon}
                  {look(step).label}
                </span>
              ))}
            </span>
          )}
        </Tag>
      </button>
    )
  }
  const group = (from: number, to: number) => (
    <div className="flex flex-wrap items-stretch justify-center" style={{ gap: GAP }}>
      {options.slice(from, to).map((s, k) => chip(s, from + k))}
    </div>
  )

  return createPortal(
    <div
      data-testid="status-wheel"
      className="fixed inset-0 z-[1000] select-none"
      style={{ touchAction: 'none' }}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        className="pointer-events-none absolute inset-0 bg-ink/55 backdrop-blur-[2px] transition-opacity duration-200"
        style={{ opacity: shown ? 1 : 0 }}
      />
      <div
        ref={block}
        role="menu"
        aria-label="Move status to"
        className="pointer-events-none absolute flex flex-col items-center gap-6 transition-[opacity,scale] duration-200 ease-out"
        style={{
          width,
          left: place ? place.x : (vw - width) / 2,
          top: place ? place.y : EDGE,
          opacity: shown ? 1 : 0,
          scale: shown ? '1' : '0.92',
        }}
      >
        {group(0, topCount)}
        <div ref={slot}>
          <div
            data-testid="wheel-token"
            className="pointer-events-auto relative cursor-grab touch-none active:cursor-grabbing"
            style={{ transform: `translate(${offset.x}px, ${offset.y}px) rotate(${clamp(offset.x / 14, -12, 12)}deg)` }}
            onPointerDown={(e) => {
              if (busy.current) return
              e.stopPropagation()
              cancelAnim.current()
              dragging.current = true
              pointerId.current = e.pointerId
              start.current = { x: e.clientX, y: e.clientY }
              startOffset.current = offsetRef.current
              tracker.current.reset()
              tracker.current.add(e.clientX, e.clientY)
            }}
          >
            {token}
          </div>
        </div>
        {group(topCount, n)}
      </div>
      {confirm !== null ? (
        <div
          data-testid="wheel-confirm"
          role="alertdialog"
          aria-label={`Move to ${look(options[confirm]).label}?`}
          className="absolute inset-x-4 bottom-8 z-20 mx-auto flex max-w-sm items-center justify-between gap-2 rounded-xl bg-white p-3 shadow-card"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <span className="text-sm font-semibold text-ink">
            Move to {look(options[confirm]).label}? This is final.
          </span>
          <span className="flex gap-2">
            <button type="button" className="rounded-lg px-3 py-1.5 text-sm text-muted" onClick={cancelConfirm}>
              Cancel
            </button>
            <button
              type="button"
              autoFocus
              className="rounded-lg bg-green px-3 py-1.5 text-sm font-semibold text-white"
              onClick={() => onPickRef.current(options[confirm])}
            >
              Move
            </button>
          </span>
        </div>
      ) : (
        <div className="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center px-3">
          <span className="rounded-2xl bg-black/70 px-4 py-2 text-center text-sm font-medium text-white">
            Drag or flick the cheque to a status · tap outside to cancel
          </span>
        </div>
      )}
    </div>,
    document.body,
  )
}

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v))
}

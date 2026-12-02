import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Drawer, Grid, Modal } from 'antd'

// ── one sheet closes before the next opens ───────────────────────────────
// Moving field to field (party -> bank) would otherwise play a close and an open on two drawers at once.
let closing = 0
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}
const nothingClosing = () => closing === 0
/** Drawer slide-out is 300ms; if afterOpenChange never reports, free the slot anyway. */
const CLOSE_FALLBACK_MS = 400

function useSequentialOpen(open: boolean, isDrawer: boolean) {
  const free = useSyncExternalStore(subscribe, nothingClosing, nothingClosing)
  const counted = useRef(false)
  const timer = useRef<number | undefined>(undefined)
  const wasOpen = useRef(open)
  const release = () => {
    window.clearTimeout(timer.current)
    if (counted.current) {
      counted.current = false
      closing -= 1
      emit()
    }
  }
  // open -> closed: this drawer holds the slot until its exit animation is over
  if (isDrawer && wasOpen.current && !open && !counted.current) {
    counted.current = true
    closing += 1
    queueMicrotask(emit)
    timer.current = window.setTimeout(release, CLOSE_FALLBACK_MS)
  }
  wasOpen.current = open
  useEffect(() => release, []) // eslint-disable-line react-hooks/exhaustive-deps
  return { effectiveOpen: open && (free || counted.current), release }
}

/** Space the on-screen keyboard takes from the bottom, via visualViewport (iOS does not shrink dvh). */
function useKeyboardInset() {
  const [s, setS] = useState({ inset: 0, vvh: 0 })
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const update = () => setS({ inset: Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)), vvh: Math.round(vv.height) })
    update()
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    return () => {
      vv.removeEventListener('resize', update)
      vv.removeEventListener('scroll', update)
    }
  }, [])
  return s
}

/** Touch-first device: the on-screen keyboard would cover a sheet, so do not pop it up unasked. */
export const isTouchDevice = () => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches

/** Modal from the md breakpoint up, half-height bottom Drawer below it (same pattern as the New cheque form). */
export default function Popup({
  title,
  open,
  onClose,
  children,
}: {
  title: string
  open: boolean
  onClose: () => void
  children: ReactNode
}) {
  const screens = Grid.useBreakpoint()
  const isDrawer = !screens.md
  const { effectiveOpen, release } = useSequentialOpen(open, isDrawer)
  const { inset, vvh } = useKeyboardInset()
  if (!isDrawer)
    return (
      <Modal title={title} open={open} onCancel={onClose} footer={null} destroyOnHidden>
        {children}
      </Modal>
    )
  const keyboardOpen = inset > 80
  return (
    <Drawer
      title={title}
      open={effectiveOpen}
      onClose={onClose}
      placement="bottom"
      destroyOnHidden
      afterOpenChange={(o) => {
        if (!o) release()
      }}
      styles={{
        wrapper: {
          height: 'auto',
          maxHeight: keyboardOpen ? `${Math.max(200, Math.min(Math.round(window.innerHeight * 0.6), vvh - 16))}px` : '60dvh',
          bottom: keyboardOpen ? inset : undefined,
          transition: 'bottom 0.2s ease, max-height 0.2s ease',
        },
        section: { borderTopLeftRadius: 16, borderTopRightRadius: 16, display: 'flex', flexDirection: 'column', maxHeight: 'inherit' },
        body: { overflowY: 'auto', overscrollBehavior: 'contain', paddingTop: 4 },
      }}
    >
      <div data-testid="sheet-handle" aria-hidden className="mx-auto -mt-1 mb-3 h-1 w-10 rounded-full bg-line" />
      {children}
    </Drawer>
  )
}

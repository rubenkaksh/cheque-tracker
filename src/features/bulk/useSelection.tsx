import { useRef, useState } from 'react'
import { Modal, message } from 'antd'
import { CheckCircleOutlined, CloseCircleOutlined } from '@ant-design/icons'
import type { Cheque } from '../../data/chequeRepo'
import { countCheques, runBulk } from './bulkActions'

/**
 * Select mode of one list. `visible` is what is on screen now: the effective selection is the picked ids
 * among them, so a filtered-out cheque is never acted upon.
 */
export function useSelection(visible: Cheque[], reload: () => Promise<void>) {
  const [selecting, setSelecting] = useState(false)
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState(false)
  /** Counts select sessions: a run that outlives its session must not touch the next one. */
  const session = useRef(0)
  const selected = selecting ? visible.filter((c) => picked.has(c.id)) : []

  function reset(on: boolean) {
    session.current += 1
    setSelecting(on)
    setPicked(new Set())
  }

  async function run<T>(items: T[], chequeOf: (item: T) => Cheque, act: (item: T) => Promise<unknown>, done: string) {
    const mine = session.current
    setBusy(true)
    try {
      const { succeeded, failures } = await runBulk(items, chequeOf, act)
      await reload()
      if (failures.length === 0) {
        message.success({ content: `${countCheques(succeeded)} ${done}`, icon: <CheckCircleOutlined className="mr-2 text-green-700" /> })
        if (session.current === mine) reset(false)
        return
      }
      if (session.current === mine) setPicked(new Set(failures.map((f) => f.cheque.id)))
      Modal.error({
        title: `${countCheques(failures.length)} failed`,
        icon: <CloseCircleOutlined />,
        content: (
          <div data-testid="bulk-failures">
            <ul className="m-0 pl-4">
              {failures.map((f) => (
                <li key={f.cheque.id}>
                  {f.cheque.party} · {f.cheque.chequeNoNorm}: {f.message}
                </li>
              ))}
            </ul>
            <div className="mt-2">{succeeded} succeeded.</div>
          </div>
        ),
      })
    } finally {
      setBusy(false)
    }
  }

  return {
    selecting,
    busy,
    visible,
    selected,
    has: (id: string) => picked.has(id),
    toggle: (id: string) =>
      setPicked((cur) => {
        const next = new Set(cur)
        if (!next.delete(id)) next.add(id)
        return next
      }),
    selectAll: (on: boolean) => setPicked(new Set(on ? visible.map((c) => c.id) : [])),
    start: () => reset(true),
    cancel: () => reset(false),
    run,
  }
}

export type Selection = ReturnType<typeof useSelection>

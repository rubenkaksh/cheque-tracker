import { useEffect, useState } from 'react'
import { Alert, Button, Spin, message } from 'antd'
import { CloseCircleOutlined, DownloadOutlined, InfoCircleOutlined, LoadingOutlined, ReloadOutlined, WhatsAppOutlined } from '@ant-design/icons'
import type { Cheque } from '../../data/chequeRepo'
import { todayKathmandu } from '../../lib/bsdate'
import { renderShareImages } from './shareImage'

type State = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; files: File[]; urls: string[] }

function canShareFiles(files: File[]): boolean {
  try {
    return !!navigator.canShare?.({ files })
  } catch {
    return false
  }
}

/** Owner 2026-12-05: a screenshot of the selected cheques, shared to WhatsApp. */
export default function SharePanel({ cheques }: { cheques: Cheque[] }) {
  const [state, setState] = useState<State>({ kind: 'loading' })
  const [attempt, setAttempt] = useState(0)

  // drawn before the tap: navigator.share must be called straight from the click
  useEffect(() => {
    let alive = true
    const urls: string[] = []
    setState({ kind: 'loading' })
    renderShareImages(cheques, todayKathmandu())
      .then((files) => {
        if (!alive) return
        for (const f of files) urls.push(URL.createObjectURL(f))
        setState({ kind: 'ready', files, urls })
      })
      .catch((e) => {
        if (alive) setState({ kind: 'error', message: e instanceof Error ? e.message : 'Could not create the image' })
      })
    return () => {
      alive = false
      urls.forEach((u) => URL.revokeObjectURL(u))
    }
  }, [cheques, attempt])

  if (state.kind === 'loading')
    return (
      <div className="flex items-center justify-center gap-2 py-8" data-testid="share-loading">
        <Spin indicator={<LoadingOutlined spin />} />
        <span>Drawing the image…</span>
      </div>
    )
  if (state.kind === 'error')
    return (
      <Alert
        data-testid="share-error"
        type="error"
        showIcon
        icon={<CloseCircleOutlined />}
        message={state.message}
        action={
          <Button size="small" icon={<ReloadOutlined />} onClick={() => setAttempt((n) => n + 1)}>
            Retry
          </Button>
        }
      />
    )

  const { files, urls } = state
  const shareable = canShareFiles(files)

  async function share() {
    try {
      await navigator.share({ files })
    } catch (e) {
      if ((e as { name?: string } | null)?.name === 'AbortError') return
      message.error(e instanceof Error ? e.message : 'Could not share the image')
    }
  }

  function download() {
    urls.forEach((url, i) => {
      const a = document.createElement('a')
      a.href = url
      a.download = files[i].name
      a.click()
    })
  }

  return (
    <div className="flex flex-col gap-3" data-testid="share-panel">
      {urls.map((url, i) => (
        <img key={url} src={url} alt={`Cheques image ${i + 1} of ${urls.length}`} className="w-full rounded border border-line" />
      ))}
      {!shareable && <Alert type="info" showIcon icon={<InfoCircleOutlined />} message="This browser cannot share images directly. Download it and attach it in WhatsApp." />}
      <div className="flex flex-wrap gap-2">
        <Button type="primary" icon={<WhatsAppOutlined />} disabled={!shareable} onClick={() => void share()}>
          Share to WhatsApp
        </Button>
        <Button icon={<DownloadOutlined />} onClick={download}>
          Download image
        </Button>
      </div>
    </div>
  )
}

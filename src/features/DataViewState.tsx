import { Button, Spin } from 'antd'
import { InboxOutlined, WarningOutlined } from '@ant-design/icons'

export default function DataViewState({ kind, title, detail, onRetry }: {
  kind: 'loading' | 'empty' | 'error'
  title: string
  detail?: string
  onRetry?: () => void
}) {
  return <div role={kind === 'error' ? 'alert' : 'status'}
    className="flex flex-col items-center gap-2 rounded-lg border border-line bg-white px-4 py-6 text-center">
    <div aria-hidden className={`grid h-11 w-11 place-items-center rounded-xl text-2xl ${kind === 'error' ? 'bg-soft-red text-red' : kind === 'empty' ? 'bg-soft-amber text-amber' : 'bg-soft-green text-green'}`}>
      {kind === 'loading' ? <Spin /> : kind === 'empty' ? <InboxOutlined /> : <WarningOutlined />}
    </div>
    <strong>{title}</strong>
    {detail && <span className="text-sm text-muted">{detail}</span>}
    {onRetry && <Button size="small" onClick={onRetry}>Retry</Button>}
  </div>
}

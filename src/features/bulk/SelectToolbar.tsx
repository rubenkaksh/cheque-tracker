import { Button, Checkbox } from 'antd'
import { CheckSquareOutlined, CloseOutlined } from '@ant-design/icons'
import type { Selection } from './useSelection'

/** Top right of a list: Select, or in select mode "Select all" and Cancel. */
export default function SelectToolbar({ selection, disabled }: { selection: Selection; disabled?: boolean }) {
  const { selecting, busy, visible, selected } = selection
  const all = visible.length > 0 && selected.length === visible.length
  return (
    <div className="mb-2 flex min-h-8 items-center justify-end gap-3">
      {selecting ? (
        <>
          <Checkbox
            data-testid="select-all"
            checked={all}
            indeterminate={!all && selected.length > 0}
            disabled={busy || visible.length === 0}
            onChange={(e) => selection.selectAll(e.target.checked)}
          >
            Select all
          </Checkbox>
          <Button icon={<CloseOutlined />} onClick={selection.cancel} disabled={busy}>
            Cancel
          </Button>
        </>
      ) : (
        <Button icon={<CheckSquareOutlined />} data-testid="select-start" onClick={selection.start} disabled={disabled || busy || visible.length === 0}>
          Select
        </Button>
      )}
    </div>
  )
}

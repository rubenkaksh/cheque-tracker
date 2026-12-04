import { Grid, Segmented } from 'antd'
import { AppstoreOutlined, TableOutlined, UnorderedListOutlined } from '@ant-design/icons'
import { useStored } from '../lib/useStored'

export type ViewMode = 'list' | 'grid' | 'table'
type Layout = 'list' | 'grid'

/**
 * Owner 2026-12-03: every tab, dashboard and agents, can show cards or a table.
 * Cards-or-table is remembered per tab; list-or-grid once per screen.
 */
export function useViewMode(screen: 'dashboard' | 'agents', tab: string, tableByDefault: boolean, cardsByDefault: Layout) {
  const [shape, setShape] = useStored(`ct.view.${screen}.${tab}`, ['cards', 'table'] as const, tableByDefault ? 'table' : 'cards')
  const [layout, setLayout] = useStored<Layout>(`ct.${screen}.layout`, ['list', 'grid'], cardsByDefault)
  const mode: ViewMode = shape === 'table' ? 'table' : layout
  const setMode = (m: ViewMode) => {
    if (m === 'table') return setShape('table')
    setShape('cards')
    setLayout(m)
  }
  return { mode, layout, setMode }
}

export default function ViewModeSwitch({ value, onChange, disabled }: { value: ViewMode; onChange: (m: ViewMode) => void; disabled?: boolean }) {
  const screens = Grid.useBreakpoint()
  const option = (v: ViewMode, icon: React.ReactNode, name: string, className?: string) => ({
    value: v,
    icon,
    className,
    label: <span className="sr-only">{name}</span>,
    title: name,
  })
  return (
    <div data-testid="layout-toggle" className="shrink-0">
      <Segmented<ViewMode>
        aria-label="View as"
        disabled={disabled}
        // below lg the grid is one column, the same as the list: offer List and Table only
        value={value === 'grid' && !screens.lg ? 'list' : value}
        onChange={onChange}
        options={[
          option('list', <UnorderedListOutlined />, 'List'),
          option('grid', <AppstoreOutlined />, 'Grid', 'max-lg:!hidden'),
          option('table', <TableOutlined />, 'Table'),
        ]}
      />
    </div>
  )
}

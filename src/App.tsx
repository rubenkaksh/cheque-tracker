import { useRef, useState } from 'react'
import { Button, ConfigProvider, Dropdown, Layout, Menu, Modal, Spin } from 'antd'
import Dashboard from './features/Dashboard'
import NewChequePage from './features/cheque/NewChequePage'
import BanksPage from './features/BanksPage'
import PartiesPage from './features/PartiesPage'
import AgentsPage from './features/AgentsPage'
import ImportPage from './features/import/ImportPage'
import LoginPage from './features/LoginPage'
import { AuthProvider, useAuth } from './lib/auth'

/** 'import' is reached from the dashboard's Import button, not from the menu. */
type Tab = 'dashboard' | 'new' | 'banks' | 'parties' | 'agents' | 'import'

function Shell() {
  const { session, role, loading, signOut } = useAuth()
  const [tab, setTabNow] = useState<Tab>('dashboard')
  const newDirty = useRef(false)
  const [importFile, setImportFile] = useState<File | null>(null)
  /** Leaving a half-filled new cheque asks first. */
  function setTab(next: Tab) {
    if (tab === 'new' && next !== 'new' && newDirty.current) {
      Modal.confirm({
        title: 'Discard this cheque?',
        content: 'What you filled in on the new cheque will be lost.',
        okText: 'Discard',
        okButtonProps: { danger: true },
        cancelText: 'Keep filling',
        onOk: () => {
          newDirty.current = false
          setTabNow(next)
        },
      })
      return
    }
    setTabNow(next)
  }

  if (loading) return <Spin className="!block !mt-16" />
  if (!session) return <LoginPage />

  const isAdmin = role === 'admin'
  const items = [{ key: 'dashboard', label: 'Dashboard' }, ...(isAdmin
      ? [
          { key: 'new', label: 'New cheque' },
          { key: 'banks', label: 'Banks' },
          { key: 'parties', label: 'Parties' },
          { key: 'agents', label: 'Agents' },
        ]
      : []),
  ]
  const email = session.user.email ?? ''

  return (
    <Layout className="min-h-screen">
      <Layout.Header className="flex !h-auto max-sm:!leading-[52px] flex-wrap items-center gap-x-4 !px-3 sm:flex-nowrap sm:!px-6">
        <span className="whitespace-nowrap font-display font-bold text-white">Collection Desk</span>
        <Menu
          theme="dark"
          mode="horizontal"
          selectedKeys={[tab]}
          onClick={({ key }) => setTab(key as Tab)}
          // Phone: own full-width row that scrolls sideways; never folds tabs into a hidden "..." menu.
          disabledOverflow
          className="order-last -mx-3 min-w-0 basis-[calc(100%+1.5rem)] overflow-x-auto whitespace-nowrap max-sm:[&_.ant-menu-item]:!px-2 max-sm:[&_.ant-menu-item]:!leading-[44px] sm:order-none sm:mx-0 sm:flex-1 sm:basis-auto"
          items={items}
        />
        <Dropdown
          trigger={['click']}
          menu={{
            items: [{ key: 'logout', label: 'Logout' }],
            onClick: () => void signOut(),
          }}
        >
          <Button type="text" className="ml-auto max-w-[60vw] truncate !text-white sm:max-w-none" data-testid="user-menu">
            {email} ({role ?? 'no role'})
          </Button>
        </Dropdown>
      </Layout.Header>
      <Layout.Content>
        {tab === 'new' ? (
          <NewChequePage onDone={() => setTab('dashboard')} onDirtyChange={(d) => (newDirty.current = d)} />
        ) : tab === 'banks' && isAdmin ? (
          <BanksPage />
        ) : tab === 'parties' && isAdmin ? (
          <PartiesPage />
        ) : tab === 'agents' && isAdmin ? (
          <AgentsPage />
        ) : tab === 'import' && isAdmin ? (
          <ImportPage file={importFile} onDone={() => setTab('dashboard')} />
        ) : (
          <Dashboard
            onNew={() => setTab('new')}
            onImport={(f) => {
              setImportFile(f)
              setTab('import')
            }}
          />
        )}
      </Layout.Content>
    </Layout>
  )
}

export default function App() {
  return (
    <ConfigProvider
      theme={{
        token: { colorPrimary: '#174d3c', fontFamily: "'DM Sans', system-ui, sans-serif" },
        components: {
          // theme.css --color-sidebar / --color-green, instead of antd's default navy #001529
          Layout: { headerBg: '#123c32' },
          Menu: { darkItemBg: '#123c32', darkItemSelectedBg: '#174d3c', darkPopupBg: '#123c32' },
        },
      }}
    >
      <AuthProvider>
        <Shell />
      </AuthProvider>
    </ConfigProvider>
  )
}

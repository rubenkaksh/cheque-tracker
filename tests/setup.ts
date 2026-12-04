import { afterAll } from 'vitest'
import { createElement, type ReactNode } from 'react'
import { ConfigProvider, Modal, message } from 'antd'
import '@testing-library/jest-dom/vitest'

if (!window.matchMedia) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  })
}

import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

afterEach(() => cleanup())

if (!('ResizeObserver' in globalThis)) {
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverStub
}

// no animation timers in the static boxes and toasts: they would outlive the test file
ConfigProvider.config({ holderRender: (children: ReactNode) => createElement(ConfigProvider, { theme: { token: { motion: false } } }, children) })

// antd's static confirm boxes and toasts live outside the test's tree: close them and let React
// finish before jsdom is torn down, or a late render throws "window is not defined".
afterAll(async () => {
  // only when a test opened one: message.destroy() would otherwise create the holder itself
  if (!document.querySelector('.ant-modal-root, .ant-message')) return
  Modal.destroyAll()
  message.destroy()
  await new Promise((r) => setTimeout(r, 100))
})

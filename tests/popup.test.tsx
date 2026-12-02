import { render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useState } from 'react'
import Popup from '../src/features/Popup'

function Two() {
  const [a, setA] = useState(true)
  return (
    <>
      <button onClick={() => setA(false)}>swap</button>
      <Popup title="First" open={a} onClose={() => {}}>one</Popup>
      <Popup title="Second" open={!a} onClose={() => {}}>two</Popup>
    </>
  )
}

describe('Popup (T361)', () => {
  it('below md is a half-height bottom drawer, not the large one', async () => {
    render(<Popup title="T" open onClose={() => {}}>body</Popup>)
    const wrap = await waitFor(() => {
      const w = document.querySelector<HTMLElement>('.ant-drawer-content-wrapper')
      expect(w).not.toBeNull()
      return w!
    })
    expect(wrap.style.height).toBe('auto')
    expect(wrap.style.maxHeight).toBe('60dvh')
    expect(document.querySelector('.ant-drawer-large')).toBeNull()
    expect(screen.getByTestId('sheet-handle')).toBeInTheDocument()
  })

  it('the next sheet opens only after the previous one has closed', async () => {
    render(<Two />)
    await screen.findByText('one')
    screen.getByText('swap').click()
    // not both at once
    expect(screen.queryByText('two')).not.toBeInTheDocument()
    // waits past the 400ms fallback; by the time 'two' shows, 'one' must be gone
    await waitFor(() => expect(screen.getByText('two')).toBeInTheDocument(), { timeout: 3000 })
    expect(screen.queryByText('one')).not.toBeInTheDocument()
  })
})

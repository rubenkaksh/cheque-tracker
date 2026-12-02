import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import BankBanner from '../src/features/cheque/BankBanner'

describe('BankBanner (T362)', () => {
  it('has a slanted right edge via clip-path and the bank colour', () => {
    render(<BankBanner name="Nepal Bank" color="#174d3c" testId="b" />)
    const el = screen.getByTestId('b')
    expect(el.style.clipPath).toMatch(/^polygon\(.*calc\(100% - 0\.6em\) 100%.*\)$/)
    expect(el).toHaveStyle({ background: '#174d3c' })
  })

  it('wraps a long name instead of clipping it', () => {
    render(<BankBanner name="Rastriya Banijya Bank Limited Head Office Branch" testId="b" />)
    const el = screen.getByTestId('b')
    expect(el.className).toContain('[overflow-wrap:anywhere]')
    expect(el.className).not.toContain('truncate')
    expect(el).toHaveTextContent('Rastriya Banijya Bank Limited Head Office Branch')
  })
})

describe('Bank kind icon (T469)', () => {
  it('saccos shows the SACCOS icon, bank and missing kind show the bank icon', () => {
    const { rerender } = render(<BankBanner name="Some Saccos" kind="saccos" />)
    expect(screen.getByRole('img', { name: 'SACCOS' })).toHaveAttribute('data-kind', 'saccos')
    rerender(<BankBanner name="Some Bank" kind="bank" />)
    expect(screen.getByRole('img', { name: 'Bank' })).toHaveAttribute('data-kind', 'bank')
    rerender(<BankBanner name="Some Bank" />)
    expect(screen.getByRole('img', { name: 'Bank' })).toHaveAttribute('data-kind', 'bank')
  })
})

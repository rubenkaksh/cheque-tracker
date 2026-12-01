import { expect, type Page } from '@playwright/test'

/**
 * Fills the one blank cheque on the New cheque page in the owner's order:
 * party → bank (sheet) → amount → cheque no → maturity (sheet, Today chip) → agent (admin only).
 * Enter / a sheet pick moves to the next empty field.
 */
export async function fillNewCheque(
  page: Page,
  opts: { party: string; bank: string; no: string; amount?: string; admin: boolean; newBank?: boolean },
) {
  await expect(page.getByTestId('new-cheque')).toBeVisible()
  await page.getByLabel('Party name', { exact: true }).fill(opts.party)
  await page.getByLabel('Party name', { exact: true }).press('Enter')

  if (opts.newBank) {
    await page.getByLabel('Find bank').fill(opts.bank)
    await page.getByRole('button', { name: `Add “${opts.bank}” as bank` }).click()
  } else {
    await page.getByRole('option', { name: new RegExp(opts.bank) }).click()
  }

  await page.getByLabel('Amount', { exact: true }).fill(opts.amount ?? '12345')
  await page.getByLabel('Amount', { exact: true }).press('Enter')
  await page.getByLabel('Cheque no', { exact: true }).fill(opts.no)
  await page.getByLabel('Cheque no', { exact: true }).press('Enter')

  // Maturity sheet: the Today chip sets Kathmandu today (due today).
  await page.getByRole('button', { name: 'Today', exact: true }).click()
  if (opts.admin) await page.getByRole('option', { name: 'No agent (stays at office)' }).click()

  await expect(page.getByTestId('add-cheque')).toHaveText('Add cheque')
  await page.getByTestId('add-cheque').click()
  await expect(page.getByTestId('added-list')).toContainText(opts.party)
  await page.getByRole('button', { name: 'Back to dashboard' }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible()
}

/** Inline edit on the dashboard card: tray Edit → tap the field → type → Enter → Done. */
export async function editChequeNo(page: Page, party: string, no: string) {
  const widget = page.getByTestId('cheque-widget').filter({ hasText: party })
  await widget.getByRole('button', { name: 'Edit' }).click()
  await widget.getByTestId('slot-chequeNo').click()
  await widget.getByLabel('Cheque no', { exact: true }).fill(no)
  await widget.getByLabel('Cheque no', { exact: true }).press('Enter')
  await widget.getByTestId('edit-done').click()
}

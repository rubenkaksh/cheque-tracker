import { test, expect, type Page } from '@playwright/test'
import { editChequeNo, fillNewCheque } from './cheque'

// Local stack only. Admin password from env (E2E_PASSWORD).
const password = process.env.E2E_PASSWORD ?? ''

async function loginAdmin(page: Page) {
  await page.goto('./')
  await page.getByLabel('Email').fill('admin.dev@test.invalid')
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible()
}

/** Creates a cheque on the New cheque page, adding the bank from the bank sheet; the party is new by name. */
async function createWithQuickAdd(page: Page, id: string) {
  const bank = `Test Bank QA ${id}`
  const party = `Test Party QA ${id}`
  await page.getByRole('menuitem', { name: 'New cheque' }).click()
  await fillNewCheque(page, { bank, party, no: `QA${id}`, amount: '4321', admin: true, newBank: true })
  return { bank, party }
}

test('admin creates a cheque while adding a new bank and party from the popups', async ({ page }) => {
  test.skip(!password, 'E2E_PASSWORD not set')
  const id = `${Date.now().toString().slice(-6)}A`
  await loginAdmin(page)
  const { party } = await createWithQuickAdd(page, id)
  const widget = page.getByTestId('cheque-widget').filter({ hasText: party })
  await expect(widget).toBeVisible()
  await expect(widget).toContainText(`QA${id}`)
})

test('admin edits a cheque number and sees it on the widget', async ({ page }) => {
  test.skip(!password, 'E2E_PASSWORD not set')
  const id = `${Date.now().toString().slice(-6)}B`
  await loginAdmin(page)
  const { party } = await createWithQuickAdd(page, id)
  const widget = page.getByTestId('cheque-widget').filter({ hasText: party })
  await expect(widget).toContainText(`QA${id}`)
  await editChequeNo(page, party, `ED${id}`)
  await expect(page.getByTestId('cheque-widget').filter({ hasText: party })).toContainText(`ED${id}`)
})

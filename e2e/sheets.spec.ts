import { expect, test } from '@playwright/test'

// Needs the fake-data preview harness (docs/dev/preview-harness); skipped without it.
test('date sheet is at most 60% of the viewport on a phone', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'phone project only')
  const res = await page.goto('/preview.html')
  test.skip(!res || !res.ok(), 'preview harness not installed')
  await page.getByText('New', { exact: true }).first().click()
  await page.getByTestId('slot-maturityDate').click()
  const wrap = page.locator('.ant-drawer-content-wrapper')
  await expect(wrap).toBeVisible()
  await page.waitForTimeout(500)
  const h = (await wrap.boundingBox())!.height
  const vh = page.viewportSize()!.height
  expect(h).toBeLessThanOrEqual(0.6 * vh + 1)
})

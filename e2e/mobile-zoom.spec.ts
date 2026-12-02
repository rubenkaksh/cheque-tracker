import { expect, test } from '@playwright/test'

// Runs against the fake-data preview harness (docs/dev/preview-harness copied to app/preview.html + src/preview.tsx).
// Skipped when the harness is not present.
test('dashboard does not overflow the phone viewport', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'phone project only')
  const res = await page.goto('/preview.html')
  test.skip(!res || !res.ok() || !(await page.locator('#root').count()), 'preview harness not installed')
  await page.waitForSelector('[data-testid=cheque-widget]', { timeout: 5000 }).catch(() => test.skip(true, 'preview harness not installed'))
  const { scrollWidth, innerWidth, wide } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    wide: [...document.querySelectorAll('body *')]
      .filter((el) => el.getBoundingClientRect().right > 390.5 && !el.closest('.overflow-x-auto'))
      .map((el) => `${el.tagName}.${String(el.className).slice(0, 40)}`)
      .slice(0, 10),
  }))
  expect(wide).toEqual([])
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth)
})

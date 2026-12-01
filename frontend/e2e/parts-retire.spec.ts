import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { checkIn, move, newPlate, signIn } from './helpers.ts'

test('the advisor edits a part, retires it (not offered for new lines), and brings it back', async ({ page }) => {
  // A part of its own (new number every run), so the demo shelf the other tests use is left alone.
  const sku = `E2E-${Math.floor(1000 + Math.random() * 9000)}`
  await signIn(page, 'advisor')
  const nav = page.getByRole('navigation', { name: 'Main' })
  await nav.getByRole('link', { name: 'Parts' }).click()
  const add = page.getByRole('form', { name: 'Add a part' })
  await add.getByLabel('Part number').fill(sku)
  await add.getByLabel('Part name').fill('Wiper blade 16"')
  await add.getByLabel('Price (RM)').fill('28')
  await add.getByLabel('On hand now').fill('5')
  await add.getByRole('button', { name: 'Add part' }).click()
  await expect(page.getByText(`${sku} added with 5 on hand.`)).toBeVisible()

  // Edit: new name and price; the count stays.
  await page.getByRole('button', { name: `Edit ${sku}` }).click()
  const edit = page.getByRole('form', { name: `Edit ${sku}` })
  await expect(edit.getByLabel('Part name')).toBeFocused()
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze()
  expect(axe.violations.map((v) => v.id), 'axe on the edit panel').toEqual([])
  await edit.getByLabel('Part name').fill('Wiper blade 16" (silicone)')
  await edit.getByLabel('Price (RM)').fill('32.50')
  await edit.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByRole('status').filter({ hasText: `${sku} saved.` })).toBeVisible()
  await expect(page.getByRole('button', { name: `Edit ${sku}` })).toBeFocused()
  const row = page.getByRole('row').filter({ hasText: sku })
  await expect(row).toContainText('Wiper blade 16" (silicone)')
  await expect(row).toContainText('RM 32.50')
  await expect(page.getByTestId(`on-hand-${sku}`)).toHaveText('5')

  // Retire: hidden from the list unless asked for, and not offered on a job card.
  await page.getByRole('button', { name: `Edit ${sku}` }).click()
  await page.getByRole('button', { name: 'Retire part' }).click()
  await expect(page.getByRole('status').filter({ hasText: `${sku} retired.` })).toBeVisible()
  await expect(page.getByRole('row').filter({ hasText: sku })).toHaveCount(0)
  await page.getByRole('checkbox', { name: /Show retired parts/ }).check()
  await expect(page.getByRole('row').filter({ hasText: sku })).toContainText('Retired')

  const plate = newPlate()
  await checkIn(page, plate, 'Wipers smear')
  await move(page, 'Start inspection')
  const picker = page.getByRole('form', { name: 'Add a quote line' }).getByLabel('From stock')
  await expect(picker.locator('option', { hasText: 'BP-MYV-F' })).toHaveCount(1)
  await expect(picker.locator('option', { hasText: sku })).toHaveCount(0)

  // Brought back: offered again.
  await nav.getByRole('link', { name: 'Parts' }).click()
  await page.getByRole('checkbox', { name: /Show retired parts/ }).check()
  await page.getByRole('button', { name: `Edit ${sku}` }).click()
  await page.getByRole('button', { name: 'Bring back' }).click()
  await expect(page.getByRole('status').filter({ hasText: `${sku} is back in use.` })).toBeVisible()
  await nav.getByRole('link', { name: 'Job board' }).click()
  await page.getByRole('link', { name: plate }).click()
  await expect(page.getByRole('heading', { level: 1, name: plate })).toBeVisible()
  await expect(page.getByRole('form', { name: 'Add a quote line' }).getByLabel('From stock').locator('option', { hasText: sku })).toHaveCount(1)
})

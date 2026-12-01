import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { addLine, checkIn, customerLinkOf, customerPhone, move, newPlate, signIn, signOut } from './helpers.ts'

/** WCAG 2.2 A + AA as checked by axe-core (colour contrast included), plus axe's best-practice rules. */
async function expectNoViolations(page: Page, where: string) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
    .analyze()
  const found = violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)
  expect.soft(found, `axe on ${where}`).toEqual([])
}

test('every staff page and the customer page pass axe (WCAG 2.2 AA)', async ({ page, browser }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Staff sign-in' })).toBeVisible()
  await expectNoViolations(page, 'sign-in')

  await signIn(page, 'advisor')
  await expect(page.getByRole('heading', { level: 1, name: 'Job board' })).toBeVisible()
  await expectNoViolations(page, 'job board')

  const nav = page.getByRole('navigation', { name: 'Main' })
  await nav.getByRole('link', { name: 'Check in a car' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Check in a car' })).toBeVisible()
  await page.getByRole('button', { name: 'Check in', exact: true }).click()
  await expect(page.locator('[aria-invalid="true"]').first()).toBeVisible()
  await expectNoViolations(page, 'check-in with field errors')

  const plate = newPlate()
  await checkIn(page, plate, 'Axe check: brakes')
  await move(page, 'Start inspection')
  await addLine(page, 'Labour', 'Brake check', '60.00')
  await expectNoViolations(page, 'job card with a quote line')
  await move(page, 'Send quote')
  const link = await customerLinkOf(page)
  await expectNoViolations(page, 'job card with the customer link')

  for (const name of ['Staff', 'Parts']) {
    await nav.getByRole('link', { name }).click()
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
    await expectNoViolations(page, name)
  }
  await page.getByRole('link', { name: 'My password' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expectNoViolations(page, 'my password')

  const customer = await customerPhone(browser)
  await customer.page.goto(link)
  await expect(customer.page.getByRole('button', { name: 'Approve' })).toBeVisible()
  await expectNoViolations(customer.page, 'customer page')
  await customer.page.goto(link + '?lang=zh')
  await expect(customer.page.getByRole('button', { name: '批准' })).toBeVisible()
  await expectNoViolations(customer.page, 'customer page in Chinese')
  await customer.page.goto(new URL('/t/NotARealLinkNotARealLink', link).toString())
  await expect(customer.page.getByRole('heading', { level: 1, name: 'Link not valid' })).toBeVisible()
  await expectNoViolations(customer.page, 'customer page, invalid link')
  await customer.context.close()

  // The technician's own page, and a job card as the technician sees it (no quote editor, other buttons).
  await signOut(page)
  await signIn(page, 'tech')
  await nav.getByRole('link', { name: 'My jobs' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'My jobs' })).toBeVisible()
  await expectNoViolations(page, 'my jobs (technician)')
  await nav.getByRole('link', { name: 'Job board' }).click()
  await page.getByRole('link', { name: plate }).click()
  await expect(page.getByRole('heading', { level: 1, name: plate })).toBeVisible()
  await expectNoViolations(page, 'job card (technician)')
})

test('the keyboard alone signs in, skips the menu and shows where it is', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Staff sign-in' })).toBeVisible()
  await page.keyboard.press('Tab') // the language picker comes first
  await expect(page.getByRole('combobox', { name: 'Language' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByLabel('Username')).toBeFocused()
  await page.keyboard.type('advisor')
  await page.keyboard.press('Tab')
  await page.keyboard.type('demo-kadkerja')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()

  await page.keyboard.press('Tab')
  const skip = page.getByRole('link', { name: 'Skip to the page' })
  await expect(skip).toBeFocused()
  await expect(skip).toBeInViewport() // shown while focused, hidden otherwise
  await page.keyboard.press('Enter')
  await expect(page.locator('#main')).toBeFocused()
  await page.keyboard.press('Tab')
  // The next stop is inside the page (a job on the board), not back in the menu.
  await expect(page.locator('#main a:focus, #main button:focus')).toHaveCount(1)

  // Back through every stop in the header (language, Sign out, My password, the menu links): each one shows a
  // visible white outline on the teal bar while it has the keyboard.
  const header = page.locator('header')
  const stops = ['Language', 'Sign out', 'My password', 'Parts', 'Staff', 'Check in a car', 'Job board']
  for (const name of stops) {
    await page.keyboard.press('Shift+Tab')
    const focused = header.locator(':focus')
    await expect(focused, name).toHaveAccessibleName(name)
    await expect(focused, name).toHaveCSS('outline-style', 'solid')
    await expect(focused, name).toHaveCSS('outline-color', 'rgb(255, 255, 255)')
  }
  await page.keyboard.press('Shift+Tab')
  await expect(skip).toBeFocused()
})

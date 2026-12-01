// Records the README demo (docs/demo.gif): check-in -> quote from stock -> customer approves on the link ->
// the part comes off the shelf. Needs the API with the demo profile and the built app on vite preview:
//   (backend) java -jar target/kadkerja-*.jar --spring.profiles.active=demo
//   (frontend) npm run build && npx vite preview --port 4173
//   node scripts/record-demo.mjs /tmp/kk-video && ffmpeg ... (see the README's "How it is built")
// All names, phones and plates are made up.
import { chromium } from '@playwright/test'

const out = process.argv[2] ?? '/tmp/kk-video'
const base = process.env.DEMO_BASE_URL ?? 'http://localhost:4173'
const size = { width: 1100, height: 760 }
const browser = await chromium.launch()
const context = await browser.newContext({ viewport: size, recordVideo: { dir: out, size } })
const page = await context.newPage()
const pause = (ms) => page.waitForTimeout(ms)
const type = (locator, text) => locator.pressSequentially(text, { delay: 25 })

await page.goto(base)
await pause(600)
await type(page.getByLabel('Username'), 'advisor')
await type(page.getByLabel('Password'), 'demo-kadkerja')
await page.getByRole('button', { name: 'Sign in' }).click()
await page.getByRole('heading', { level: 1, name: 'Job board' }).waitFor()
await pause(1500)

await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Check in a car' }).click()
await page.getByRole('heading', { level: 1, name: 'Check in a car' }).waitFor()
await type(page.getByLabel('Name'), 'Nurul Demo')
await type(page.getByLabel('Phone'), '012-0005678')
await type(page.getByLabel('Plate'), 'VDM 2468')
await type(page.getByLabel('Make'), 'Proton')
await type(page.getByLabel('Model'), 'Persona')
await page.getByLabel('Year').fill('2018')
await page.getByLabel('Mileage (km)').fill('96500')
await type(page.getByLabel('Complaint'), 'Brakes squeal when stopping.')
await pause(400)
await page.getByRole('button', { name: 'Check in', exact: true }).click()
await page.getByRole('heading', { level: 1, name: 'VDM 2468' }).waitFor()
await pause(1200)

await page.getByRole('button', { name: 'Start inspection', exact: true }).click()
const form = page.getByRole('form', { name: 'Add a quote line' })
await form.waitFor()
await pause(700)
const pads = await form.getByLabel('From stock').locator('option', { hasText: 'BP-MYV-F' }).getAttribute('value')
await form.getByLabel('From stock').selectOption(pads)
await pause(900)
await form.getByRole('button', { name: 'Add line' }).click()
await page.getByText('stock BP-MYV-F').waitFor()
await form.getByLabel('Kind').selectOption({ label: 'Labour' })
await type(form.getByLabel('Description'), 'Brake service')
await type(form.getByLabel('Unit price (RM)'), '60')
await form.getByRole('button', { name: 'Add line' }).click()
await page.getByRole('button', { name: 'Remove Brake service' }).waitFor()
await page.getByTestId('total').scrollIntoViewIfNeeded()
await pause(1500)

await page.getByRole('button', { name: 'Send quote', exact: true }).click()
const link = page.getByRole('textbox', { name: 'Customer link' })
await link.waitFor()
await link.scrollIntoViewIfNeeded()
await pause(1500)
const url = await link.inputValue()

// What the customer sees on the link (no account).
await page.goto(url)
await page.getByRole('heading', { name: 'Your quote is ready' }).waitFor()
await pause(1500)
await page.getByRole('button', { name: 'Approve', exact: true }).click()
await pause(900)
await page.getByRole('button', { name: 'Yes, approve' }).click()
await page.getByRole('heading', { name: 'Quote approved – repair starts soon' }).waitFor()
await pause(1600)

// Back at the counter: approved by the customer, and the pads came off the shelf.
await page.goBack()
await page.getByText('by customer (link)').waitFor()
await page.getByText('by customer (link)').scrollIntoViewIfNeeded()
await pause(1600)
await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Parts' }).click()
await page.getByTestId('on-hand-BP-MYV-F').waitFor()
await pause(1000)
await page.getByRole('button', { name: 'History of BP-MYV-F' }).click()
await pause(2200)

await context.close()
await browser.close()
console.log('video in', out)

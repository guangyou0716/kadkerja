import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { fakeApi, PARTS, renderAt, TECH } from '../test/render'

const bodyOf = (init: RequestInit | undefined) => JSON.parse(String(init?.body))
const posts = (api: ReturnType<typeof fakeApi>, url: string) =>
  api.mock.calls.filter(([u, i]) => u === url && i?.method === 'POST').map(([, i]) => bodyOf(i))

describe('Parts page', () => {
  it('lists the shelf with counts; a count below zero says how many to order', async () => {
    fakeApi(() => ({ body: {} }))
    renderAt('/parts')
    const table = await screen.findByRole('table')
    const rows = within(table).getAllByRole('row').slice(1)
    expect(rows.map((r) => r.querySelector('td')?.textContent)).toEqual(['BP-MYV-F', 'OIL-5W30-4'])
    expect(screen.getByTestId('on-hand-OIL-5W30-4')).toHaveTextContent('-1')
    expect(within(rows[1]).getByText('1 to order')).toBeInTheDocument()
    expect(within(rows[0]).queryByText('Low')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Parts' })).toHaveAttribute('aria-current', 'page')
  })

  it('a technician sees the shelf and history but cannot change it', async () => {
    const user = userEvent.setup()
    fakeApi((url) =>
      url === '/api/parts/31/movements'
        ? { body: [{ id: 1, at: '2026-11-27T01:00:00Z', change: -2, reason: 'TAKEN', jobId: 7, jobNumber: 'KK-2026-0007', by: null }] }
        : { body: {} },
    { me: TECH })
    renderAt('/parts')
    await screen.findByRole('table')
    expect(screen.queryByRole('button', { name: 'Receive BP-MYV-F' })).not.toBeInTheDocument()
    expect(screen.queryByRole('form', { name: 'Add a part' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'History of BP-MYV-F' }))
    const link = await screen.findByRole('link', { name: 'Taken for KK-2026-0007 (customer approved)' })
    expect(link).toHaveAttribute('href', '/jobs/7')
    expect(screen.getByText('-2')).toBeInTheDocument()
  })

  it('receives a delivery and refreshes the shelf', async () => {
    const user = userEvent.setup()
    let received = false
    const api = fakeApi((url, init) => {
      if (url === '/api/parts/31/receive' && init?.method === 'POST') {
        received = true
        return { body: { ...PARTS[0], onHand: 10 } }
      }
      return { body: {} }
    }, { parts: PARTS })
    renderAt('/parts')
    await screen.findByRole('table')
    await user.click(screen.getByRole('button', { name: 'Receive BP-MYV-F' }))
    const qty = screen.getByLabelText('How many BP-MYV-F arrived?')
    await user.clear(qty)
    await user.click(screen.getByRole('button', { name: 'Add to stock' }))
    expect(await screen.findByText('At least 1')).toBeInTheDocument()
    expect(received).toBe(false)
    await user.type(qty, '4')
    await user.click(screen.getByRole('button', { name: 'Add to stock' }))
    await waitFor(() => expect(posts(api, '/api/parts/31/receive')).toEqual([{ quantity: 4 }]))
    // The form closes and the list is asked for again.
    await waitFor(() => expect(screen.queryByLabelText('How many BP-MYV-F arrived?')).not.toBeInTheDocument())
    expect(api.mock.calls.filter(([u, i]) => u === '/api/parts' && (i?.method ?? 'GET') === 'GET').length).toBeGreaterThan(1)
  })

  it('a stocktake starts from the current count (zero when below zero)', async () => {
    const user = userEvent.setup()
    const api = fakeApi(() => ({ body: { ...PARTS[1], onHand: 2 } }))
    renderAt('/parts')
    await screen.findByRole('table')
    await user.click(screen.getByRole('button', { name: 'Count OIL-5W30-4' }))
    const count = screen.getByLabelText('How many OIL-5W30-4 are on the shelf?')
    expect(count).toHaveValue(0)
    await user.clear(count)
    await user.type(count, '2')
    await user.click(screen.getByRole('button', { name: 'Save count' }))
    await waitFor(() => expect(posts(api, '/api/parts/32/count')).toEqual([{ onHand: 2 }]))
  })

  it('adds a part, showing a taken part number next to the field', async () => {
    const user = userEvent.setup()
    let taken = true
    const api = fakeApi((url, init) => {
      if (url === '/api/parts' && init?.method === 'POST') {
        if (taken) {
          taken = false
          return { status: 409, body: { detail: 'Some fields need fixing.', fields: { sku: 'this part number is already in stock' } } }
        }
        return { status: 201, body: { id: 40, sku: 'WIP-14', name: 'Wiper blade 14"', unitPriceSen: 2500, onHand: 8, reorderLevel: 2, low: false } }
      }
      return { body: {} }
    })
    renderAt('/parts')
    await screen.findByRole('table')
    await user.type(screen.getByLabelText('Part number'), ' wip-14 ')
    await user.type(screen.getByLabelText('Part name'), 'Wiper blade 14"')
    await user.type(screen.getByLabelText('Price (RM)'), '25')
    await user.clear(screen.getByLabelText('On hand now'))
    await user.type(screen.getByLabelText('On hand now'), '8')
    await user.clear(screen.getByLabelText('Low at'))
    await user.type(screen.getByLabelText('Low at'), '2')
    await user.click(screen.getByRole('button', { name: 'Add part' }))
    expect(await screen.findByText('this part number is already in stock')).toBeInTheDocument()
    expect(screen.getByLabelText('Part number')).toHaveAttribute('aria-invalid', 'true')
    await user.click(screen.getByRole('button', { name: 'Add part' }))
    expect(await screen.findByText('WIP-14 added with 8 on hand.')).toBeInTheDocument()
    expect(posts(api, '/api/parts').at(-1)).toEqual({ sku: 'wip-14', name: 'Wiper blade 14"', unitPriceSen: 2500, onHand: 8, reorderLevel: 2 })
  })

  it('refuses a price it cannot read without calling the server', async () => {
    const user = userEvent.setup()
    const api = fakeApi(() => ({ body: {} }))
    renderAt('/parts')
    await screen.findByRole('table')
    await user.type(screen.getByLabelText('Part number'), 'X-1')
    await user.type(screen.getByLabelText('Part name'), 'X')
    await user.type(screen.getByLabelText('Price (RM)'), 'abc')
    await user.click(screen.getByRole('button', { name: 'Add part' }))
    expect(await screen.findByText('Use an amount like 45 or 45.50')).toBeInTheDocument()
    expect(posts(api, '/api/parts')).toEqual([])
  })

  it('edits name, price and low level; the part number and count are not sent', async () => {
    const user = userEvent.setup()
    const api = fakeApi((url, init) =>
      url === '/api/parts/31' && init?.method === 'PUT'
        ? { body: { ...PARTS[0], name: 'Front pads (ceramic)', unitPriceSen: 14500, reorderLevel: 3 } }
        : { body: {} },
    )
    renderAt('/parts')
    await screen.findByRole('table')
    const edit = screen.getByRole('button', { name: 'Edit BP-MYV-F' })
    expect(edit).toHaveAttribute('aria-expanded', 'false')
    await user.click(edit)
    expect(edit).toHaveAttribute('aria-expanded', 'true')
    const form = screen.getByRole('form', { name: 'Edit BP-MYV-F' })
    const name = within(form).getByLabelText('Part name')
    expect(name).toHaveValue('Front brake pads (set)')
    expect(name).toHaveFocus()
    expect(within(form).getByLabelText('Price (RM)')).toHaveValue('128.00')
    expect(within(form).getByLabelText('Low at')).toHaveValue(2)
    await user.clear(name)
    await user.click(within(form).getByRole('button', { name: 'Save changes' }))
    expect(await within(form).findByText('Enter a name')).toBeInTheDocument()
    await user.type(name, '  Front pads (ceramic) ')
    await user.clear(within(form).getByLabelText('Price (RM)'))
    await user.type(within(form).getByLabelText('Price (RM)'), '145')
    await user.clear(within(form).getByLabelText('Low at'))
    await user.type(within(form).getByLabelText('Low at'), '3')
    await user.click(within(form).getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(screen.queryByRole('form', { name: 'Edit BP-MYV-F' })).not.toBeInTheDocument())
    const put = api.mock.calls.filter(([u, i]) => u === '/api/parts/31' && i?.method === 'PUT').map(([, i]) => bodyOf(i))
    expect(put).toEqual([{ name: 'Front pads (ceramic)', unitPriceSen: 14500, reorderLevel: 3 }])
    expect(screen.getByRole('status')).toHaveTextContent('BP-MYV-F saved.')
    // Focus goes back to the button that opened the form.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit BP-MYV-F' })).toHaveFocus())
  })

  it('retires a part: it is hidden unless asked for, marked Retired, and can be brought back', async () => {
    const user = userEvent.setup()
    let retired = false
    const api = fakeApi((url, init) => {
      if (url === '/api/parts/32/retire' && init?.method === 'POST') {
        retired = true
        return { body: { ...PARTS[1], retired: true, retiredAt: '2026-12-01T02:00:00Z' } }
      }
      if (url === '/api/parts/32/unretire' && init?.method === 'POST') return { body: PARTS[1] }
      return { body: {} }
    })
    renderAt('/parts')
    await screen.findByRole('table')
    expect(screen.queryByLabelText(/Show retired parts/)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Edit OIL-5W30-4' }))
    expect(screen.getByText(/A retired part is not offered for new quote lines/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Retire part' }))
    await waitFor(() => expect(retired).toBe(true))
    expect(posts(api, '/api/parts/32/retire')).toEqual([{}])
    expect(await screen.findByRole('status')).toHaveTextContent('OIL-5W30-4 retired. It is no longer offered for new quotes.')
  })

  it('lists retired parts only when asked, marked Retired, and brings one back', async () => {
    const user = userEvent.setup()
    const gone = { ...PARTS[1], retired: true, retiredAt: '2026-12-01T02:00:00Z' }
    const api = fakeApi((url, init) => (url === '/api/parts/32/unretire' && init?.method === 'POST' ? { body: PARTS[1] } : { body: {} }), {
      parts: [PARTS[0], gone],
    })
    renderAt('/parts')
    const table = await screen.findByRole('table')
    expect(within(table).queryByText('OIL-5W30-4')).not.toBeInTheDocument()
    const toggle = screen.getByRole('checkbox', { name: 'Show retired parts (1)' })
    await user.click(toggle)
    const row = within(table).getByText('OIL-5W30-4').closest('tr')!
    expect(within(row).getByText('Retired')).toBeInTheDocument()
    await user.click(within(row).getByRole('button', { name: 'Edit OIL-5W30-4' }))
    expect(screen.getByText('Retired 1 Dec, 10:00. Bring it back to quote it again.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Bring back' }))
    await waitFor(() => expect(posts(api, '/api/parts/32/unretire')).toEqual([{}]))
    expect(await screen.findByRole('status')).toHaveTextContent('OIL-5W30-4 is back in use.')
  })

  it('says so when every part is retired, and a technician cannot edit', async () => {
    fakeApi(() => ({ body: {} }), { me: TECH, parts: PARTS.map((p) => ({ ...p, retired: true, retiredAt: '2026-12-01T02:00:00Z' })) })
    renderAt('/parts')
    expect(await screen.findByText('All parts are retired.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Edit / })).not.toBeInTheDocument()
  })
})


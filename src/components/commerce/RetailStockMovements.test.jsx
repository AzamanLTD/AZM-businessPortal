import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const stockMovements = vi.fn();
vi.mock('@/lib/marketplaceApi', () => ({ retailApiFor: () => ({ stockMovements: (...a) => stockMovements(...a) }) }));

import RetailStockMovements, { stockNote, unitsText } from './RetailStockMovements';

const line = (extra) => ({ productId: 'p1', name: 'Rice 5kg', photoUrl: null, change: -2, before: null, after: null, effect: 'APPLIED', ...extra });
const move = (id, extra) => ({ id, kind: 'SALE_TILL', at: '2026-12-21T09:00:00.000Z', ref: `REF-${id}`, held: false, supplier: null, by: null, lineCount: 1, lines: [line()], ...extra });
const page = (movements, nextCursor = null) => ({ success: true, movements, hasMore: Boolean(nextCursor), nextCursor });

function mount(showSerials = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const history = (enabled) => <QueryClientProvider client={client}><RetailStockMovements enabled={enabled} showSerials={showSerials} /></QueryClientProvider>;
  const view = render(history(true));
  return { ...view, client, setEnabled: (enabled) => view.rerender(history(enabled)) };
}
afterEach(() => { cleanup(); stockMovements.mockReset(); });

describe('the words', () => {
  it('counts in units, and an unknown change is a dash, never 0', () => {
    expect([unitsText(24), unitsText(-1), unitsText(0), unitsText(null)]).toEqual(['+24 units', '−1 unit', 'No change', '—']);
  });
  it('never claims a stock change the server did not prove', () => {
    expect(stockNote(line({ before: 3, after: 27 }))).toBe('Stock 3 → 27');
    expect(stockNote(line({ after: 4 }))).toBe('Stock — → 4');
    expect(stockNote(line({ before: 4 }))).toBe('Stock 4 → no longer counted');
    expect(stockNote(line())).toBeNull();
    expect(stockNote(line({ effect: 'NOT_TRACKED' }))).toMatch(/Not counted/);
    expect(stockNote(line({ effect: 'NOT_LINKED' }))).toMatch(/Not tied to a product/);
    expect(stockNote(line({ effect: 'UNKNOWN' }))).toMatch(/not recorded/);
  });
});

describe('the History tab', () => {
  it('distinguishes transfers from figure corrections using only the recorded action', async () => {
    stockMovements.mockResolvedValue(page([
      move('a', { kind: 'ADJUST', transferKind: 'DISPATCH' }),
      move('b', { kind: 'ADJUST', transferKind: 'RECEIVE' }),
      move('c', { kind: 'ADJUST', transferKind: 'RETURN' }),
      move('d', { kind: 'ADJUST', ref: 'Transfer 1' }),
      move('e', { kind: 'RECEIPT', transferKind: 'RETURN' }),
    ]));
    mount();
    const rows = await screen.findAllByTestId('stock-movement');
    const labels = ['Sent to another branch', 'Received from another branch',
      'Returned to sending branch', 'Figure corrected', 'Received from supplier'];
    labels.forEach((label, i) => expect(rows[i]).toHaveTextContent(label));
  });

  it('shows a delivery with its supplier, who received it, the picture and the rest of its lines', async () => {
    stockMovements.mockResolvedValue(page([move('a', {
      kind: 'RECEIPT', supplier: 'Makola', by: 'ama', lineCount: 3,
      lines: [line({ change: 24, before: 3, after: 27, photoUrl: 'https://res.cloudinary.com/x/rice.jpg' })],
    })]));
    const { container } = mount();
    const row = await screen.findByTestId('stock-movement');
    for (const words of ['Received from supplier', 'REF-a · Makola · by ama', '+24 units', 'Stock 3 → 27', 'and 2 more lines']) expect(row.textContent).toContain(words);
    expect(container.querySelector('img').getAttribute('src')).toBe('https://res.cloudinary.com/x/rice.jpg');
  });

  it('a delivery ordered in packs shows its units and how it was ordered; a missing packs field changes nothing', async () => {
    stockMovements.mockResolvedValue(page([move('a', { kind: 'RECEIPT', lineCount: 2, lines: [
      line({ change: 120, before: 3, after: 123, packs: { count: 5, size: 24 } }),
      line({ name: 'Oil', change: 6, before: 0, after: 6 }),
    ] })]));
    mount();
    const [packed, single] = within(await screen.findByTestId('stock-movement')).getAllByRole('listitem');
    expect(packed.textContent).toContain('Ordered as 5 packs of 24 · Stock 3 → 123');
    expect(packed.textContent).toContain('+120 units');
    expect(single.textContent).not.toMatch(/pack/i);
  });

  it('shows supplier marks only as received, with their branch, calendar date and physical units', async () => {
    const receiptTrace = { locationId: 'osu', locationName: 'Osu', batches: [
      { size: 'UK 10', quantity: 1, batch: 'A12', bestBefore: '2028-02-29' },
      { size: 'S', quantity: 3, batch: 'B' },
    ] };
    stockMovements.mockResolvedValue(page([
      move('a', { kind: 'RECEIPT', lines: [line({ change: 4, receiptTrace })] }),
      move('b', { kind: 'ADJUST', lines: [line({ receiptTrace })] }),
      move('c', { kind: 'RECEIPT', lines: [line()] }),
      move('d', { kind: 'RECEIPT', lines: [line({ change: 7, receiptTrace })] }),
    ]));
    mount();
    const rows = await screen.findAllByTestId('stock-movement');
    expect(rows[0]).toHaveTextContent('Osu');
    expect(rows[0]).toHaveTextContent('1 unit · Size UK 10 · Batch A12 · Best before 2028-02-29');
    expect(rows[0]).toHaveTextContent('3 units · Size S · Batch B');
    for (const row of rows.slice(1)) expect(row.textContent).not.toMatch(/Batch|Best before|Osu/);
  });

  it('shows serials on a matching receipt only, with its outlet and no stock claim', async () => {
    const trace = { locationId: 'osu', locationName: 'Osu', serialNumbers: ['001', 'XB 4'] };
    const receipt = (id, change, receiptTrace, kind = 'RECEIPT') => move(id, { kind, lines: [line({ change, receiptTrace })] });
    stockMovements.mockResolvedValue(page([
      receipt('a', 2, trace),
      receipt('b', 2, { ...trace, batches: [{ batch: 'BX', quantity: 2 }] }),
      receipt('c', 3, trace), receipt('d', 2, trace, 'ADJUST'),
      receipt('e', 2, { ...trace, serialNumbers: ['XB 4', 'xb 4'] }),
      receipt('f', 2, { ...trace, locationId: null }),
    ]));
    const { setEnabled } = mount(true);
    const rows = await screen.findAllByTestId('stock-movement');
    for (const row of rows.slice(0, 2)) {
      const control = within(row).getByText('2 serial numbers');
      expect(control.closest('details').open).toBe(false);
      fireEvent.click(control);
      expect(within(row).getByText('XB 4')).toBeVisible();
      expect(within(row).getByText('001')).toBeVisible();
      expect(row).toHaveTextContent('Osu');
    }
    expect(rows[1]).toHaveTextContent('Batch BX');
    for (const row of rows.slice(2)) expect(row.textContent).not.toMatch(/XB 4|serial numbers|001/);
    setEnabled(false);
    expect(screen.queryByText('XB 4')).toBeNull();
    cleanup();
    mount(false);
    await screen.findAllByTestId('stock-movement');
    expect(screen.queryByText('XB 4')).toBeNull();
  });

  it('an unpaid app order is held, not sold', async () => {
    stockMovements.mockResolvedValue(page([move('a', { kind: 'SALE_APP', held: true })]));
    mount();
    const row = await screen.findByTestId('stock-movement');
    expect(row.textContent).toContain('Held for an app order');
    expect(row.textContent).not.toContain('Sold');
  });

  it('renders the last supplied batch even after fifty lines in the Received filter', async () => {
    const lines = Array.from({ length: 50 }, (_, i) => line({ productId: String(i), change: 1 }));
    lines.push(line({ name: 'Last delivery', change: 1, receiptTrace: {
      locationId: 'osu', locationName: 'Osu', batches: [{ quantity: 1, batch: 'End-51' }],
    } }));
    stockMovements.mockResolvedValueOnce(page([])).mockResolvedValueOnce(page([
      move('long', { kind: 'RECEIPT', lines, lineCount: lines.length }),
    ]));
    mount();
    fireEvent.click(await screen.findByRole('tab', { name: 'Received' }));
    const row = await screen.findByTestId('stock-movement');
    expect(within(row).getAllByRole('listitem')).toHaveLength(51);
    expect(row).toHaveTextContent('Batch End-51');
    expect(stockMovements).toHaveBeenLastCalledWith({ type: 'RECEIPT' });
  });

  it.each([401, 403])('withdraws older and current receipt details after a %i, even if the next refresh is offline', async (statusCode) => {
    const lines = [line({ change: 1, receiptTrace: {
      locationId: 'osu', locationName: 'Osu', batches: [{ quantity: 1, batch: 'Private-1' }],
    } })];
    stockMovements.mockResolvedValueOnce(page([move('a', { kind: 'RECEIPT', lines })], 'older'))
      .mockResolvedValueOnce(page([move('b')], 'oldest'))
      .mockRejectedValueOnce(Object.assign(new Error('Session changed'), { statusCode }))
      .mockRejectedValueOnce(new Error('Offline'));
    const { client } = mount();
    expect(await screen.findByText(/Batch Private-1/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('Show older'));
    await waitFor(() => expect(screen.getAllByTestId('stock-movement')).toHaveLength(2));
    fireEvent.click(screen.getByText('Show older'));
    expect(await screen.findByTestId('stock-history-failed')).toBeInTheDocument();
    expect(screen.queryByTestId('stock-movements')).toBeNull();
    expect(screen.queryByText('Show older')).toBeNull();
    await client.refetchQueries({ queryKey: ['retail', 'stock-movements'] });
    await waitFor(() => expect(stockMovements).toHaveBeenCalledTimes(4));
    expect(stockMovements).toHaveBeenLastCalledWith({});
    expect(screen.queryByTestId('stock-movements')).toBeNull();
    expect(screen.queryByText(/Batch Private-1/)).toBeNull();
  });

  it('keeps already loaded rows for a network failure and removes them when read access ends', async () => {
    stockMovements.mockResolvedValueOnce(page([move('a')], 'older')).mockRejectedValueOnce(new Error('Offline'));
    const { setEnabled } = mount();
    fireEvent.click(await screen.findByText('Show older'));
    expect(await screen.findByText(/Older movements could not be loaded/)).toBeInTheDocument();
    expect(screen.getByTestId('stock-movement')).toBeInTheDocument();
    setEnabled(false);
    expect(screen.queryByTestId('stock-movements')).toBeNull();
  });

  it('filters on the server and walks its cursor', async () => {
    stockMovements.mockImplementation(async ({ type, cursor }) => (type ? page([]) : cursor ? page([move('b')]) : page([move('a')], 'c1')));
    mount();
    fireEvent.click(await screen.findByText('Show older'));
    await waitFor(() => expect(screen.getAllByTestId('stock-movement')).toHaveLength(2));
    expect(stockMovements).toHaveBeenLastCalledWith({ cursor: 'c1' });
    fireEvent.click(screen.getByRole('tab', { name: 'Received' }));
    expect(await screen.findByText('Nothing has moved yet')).toBeTruthy();
    expect(stockMovements).toHaveBeenLastCalledWith({ type: 'RECEIPT' });
  });

  it('a refusal or a failure is never an empty history', async () => {
    stockMovements.mockRejectedValue(Object.assign(new Error('no'), { statusCode: 403 }));
    mount();
    expect((await screen.findByTestId('stock-history-failed')).textContent).toContain('retail.view');
    expect(screen.queryByText('Nothing has moved yet')).toBeNull();
  });
});

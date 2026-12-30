// The Orders and Order pages, mounted for real behind the stand-in servers
// (e2e/standin: home.js answers the list and the figures from the rows in
// orderRows.js; commerce.js answers one order and the changes, from the same rows).
//
//   import { registerOrdersTests } from './orders.cases';
//   registerOrdersTests();
import React from 'react';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';

import { shopOrders } from '@/lib/api';
import Orders from '@/pages/Orders';
import OrderDetail from '@/pages/OrderDetail';
import { forgetSeen, seenKey } from '@/lib/newOrders';
import { ORDER_STATUSES } from '@/lib/ordersModel';
import { asked, askedWith, mountPage, stubBrowser } from './harness';

// orderRows.js: o0 COMPLETED ama.owusu $18 (USDC); o2 PAID, cash, no escrow; o3 DELIVERED, escrow FUNDED;
// o7 PAID, escrow FUNDED; o12 PAID, escrow FUNDED; o24 DISPUTED; o25 REFUNDED; o26/o27 CANCELLED;
// o28 COMPLETED in cedis (GH₵ 120.00, cash); o29 PAID in cedis (GH₵ 95.50, cash).
// Completed revenue: GH₵ 120.00 from 1 order, $435.00 from 10.
const DETAIL = (id) => ({ route: `/orders/${id}`, path: '/orders/:id' });
const refOf = (view, id) => view.home.who.orders.find((o) => o.id === id).orderRef;

/** Wraps the stand-in's fetch to keep what was sent (the stand-in only logs the path). */
function recordBodies() {
  const sent = [];
  const inner = window.fetch;
  window.fetch = (input, init = {}) => {
    let body = null;
    try { body = init.body ? JSON.parse(init.body) : null; } catch { body = null; }
    sent.push({ url: typeof input === 'string' ? input : input.url, method: (init.method || 'GET').toUpperCase(), body });
    return inner(input, init);
  };
  return sent;
}

const board = () => screen.findByTestId('orders-board', {}, { timeout: 4000 });

export function registerOrdersTests() {
  describe('Orders (commerce)', () => {
    beforeAll(() => stubBrowser());

    // ── (a) real data, in the server's fields ────────────────────────────────
    describe('shows what the server sent', () => {
      it('names the order by its reference, the customer by username, and the money in its own currency', async () => {
        const view = mountPage(Orders, { route: '/orders' });
        await board();
        const o0 = screen.getByTestId('orders-card-o0');
        expect(within(o0).getByText(refOf(view, 'o0'))).toBeTruthy();
        expect(within(o0).getByText('ama.owusu')).toBeTruthy();
        expect(within(o0).getByText('≈ GH₵ 180.00')).toBeTruthy(); // a USDC order, in cedis at the rate
        // Cedi orders are cedis, never dollars.
        expect(within(screen.getByTestId('orders-card-o28')).getByText('GH₵ 120.00')).toBeTruthy();
        expect(within(screen.getByTestId('orders-card-o29')).getByText('GH₵ 95.50')).toBeTruthy();
        expect(screen.getByTestId('orders-card-o28').textContent).not.toContain('$');
        expect(screen.queryByText('Anonymous')).toBeNull();
        // The whole list is walked 50 at a time.
        expect(asked('/api/business/orders?limit=50')).toBe(true);
      });

      it('reaches all seven statuses: a board column and a filter for each', async () => {
        mountPage(Orders, { route: '/orders' });
        await board();
        for (const s of ORDER_STATUSES) {
          const column = screen.getByTestId(`orders-col-${s.value}`);
          expect(within(column).getByText(s.label)).toBeTruthy();
          expect(column.querySelectorAll('[data-testid^="orders-card-"]').length).toBeGreaterThan(0);
        }
        const filter = screen.getByRole('tablist', { name: 'Which orders' });
        const offered = within(filter).getAllByRole('tab').map((o) => o.textContent);
        expect(offered).toEqual(['All', ...ORDER_STATUSES.map((s) => s.label)]);
        // Choosing one asks the server for it.
        fireEvent.click(within(filter).getByRole('tab', { name: ORDER_STATUSES.find((s) => s.value === 'REFUNDED').label }));
        await waitFor(() => expect(asked('status=REFUNDED')).toBe(true));
        await waitFor(() => expect(screen.queryByTestId('orders-card-o0')).toBeNull());
        expect(screen.getByTestId('orders-card-o25')).toBeTruthy();
      });

      it('counts from the server and shows revenue in cedis: the cedi orders as they are, the USDC ones converted', async () => {
        mountPage(Orders, { route: '/orders' });
        const stats = await screen.findByTestId('orders-stats');
        await waitFor(() => expect(within(stats).getByText('30')).toBeTruthy());
        // GH₵ 120.00 of cedi orders plus 435 USDC at 10: approximate, never 120 counted as dollars.
        expect(within(screen.getByTestId('orders-revenue-revenue')).getByText('≈ GH₵ 4,470.00')).toBeTruthy();
        expect(stats.textContent).not.toMatch(/\$|USDC/);
        expect(asked('/api/business/orders/stats')).toBe(true);
      });

      it('shows the same orders in the table view', async () => {
        const view = mountPage(Orders, { route: '/orders' });
        await board();
        fireEvent.click(screen.getByRole('tab', { name: /List/ }));
        const row = await screen.findByTestId('orders-row-o29');
        // The reference stands under the name, and the name leads to the order.
        expect(row.querySelector('.rw-who__detail').textContent).toContain(refOf(view, 'o29'));
        expect(within(row).getByRole('link', { name: 'kofi.boateng' }).getAttribute('href')).toBe('/orders/o29');
        expect(within(row).getByText('GH₵ 95.50')).toBeTruthy();
        expect(within(row).getByText('Paid')).toBeTruthy();
      });
    });

    // ── (b) a failure is a failure, not a zero ───────────────────────────────
    describe('when the feed fails', () => {
      it('says the orders could not be loaded and the figures failed, never 0', async () => {
        const { container } = mountPage(Orders, { route: '/orders', fail: 'orders' });
        const failed = await screen.findByTestId('orders-failed');
        expect(failed.textContent).toMatch(/could not be loaded just now/i);
        expect(within(failed).getByRole('button', { name: /Try again/ })).toBeTruthy();
        await waitFor(() => expect(container.querySelectorAll('.i-stat[data-state="failed"]').length).toBe(4));
        expect(container.querySelectorAll('.i-stat__value').length).toBe(0);
        expect(screen.queryByText('No orders yet')).toBeNull();
      });
    });

    // ── (c) rights ───────────────────────────────────────────────────────────
    describe('asks only for what the person may read, and offers only what they may do', () => {
      it('staff without orders.view or orders.manage are not asked for the list or the figures, and are told the right', async () => {
        mountPage(Orders, { route: '/orders', as: 'staff', rights: 'restaurant.kitchen.view' });
        const refusal = await screen.findByTestId('orders-no-right');
        expect(refusal.textContent).toMatch(/orders\.view or orders\.manage/);
        expect(asked('/api/business/orders')).toBe(false);
        expect(screen.queryByTestId('orders-stats')).toBeNull();
      });

      it('staff with orders.view see the orders, but no selection, bulk change or hand-over', async () => {
        const list = mountPage(Orders, { route: '/orders', as: 'staff', rights: 'orders.view' });
        await board();
        expect(screen.getByTestId('orders-card-o2')).toBeTruthy();
        expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
        expect(screen.queryByText('Mark delivered')).toBeNull();
        list.unmount();

        mountPage(OrderDetail, { ...DETAIL('o7'), as: 'staff', rights: 'orders.view' });
        await screen.findByTestId('order-summary');
        expect(screen.queryByText('Mark as delivered')).toBeNull();
        expect(screen.queryByText('Edit')).toBeNull();
        expect(screen.queryByText('Refund')).toBeNull();
      });

      it('the owner selects orders and the bulk change reports what the server moved', async () => {
        mountPage(Orders, { route: '/orders' });
        await board();
        // o2 is paid with no escrow (moves); o7 is held in escrow (the server skips it).
        fireEvent.click(within(screen.getByTestId('orders-card-o2')).getByRole('checkbox'));
        fireEvent.click(within(screen.getByTestId('orders-card-o7')).getByRole('checkbox'));
        fireEvent.click(await screen.findByRole('button', { name: /Mark delivered/ }));
        await waitFor(() => expect(askedWith('POST', '/api/business-os/orders/bulk-status')).toBe(true));
        await waitFor(() => expect(within(screen.getByTestId('orders-col-DELIVERED')).queryByTestId('orders-card-o2')).toBeTruthy());
        expect(within(screen.getByTestId('orders-col-PAID')).getByTestId('orders-card-o7')).toBeTruthy();
      });
    });

    // ── (d) one order ────────────────────────────────────────────────────────
    describe('one order', () => {
      it('renders a delivered order with its payment in plain words and real times only', async () => {
        const view = mountPage(OrderDetail, DETAIL('o3'));
        const summary = await screen.findByTestId('order-summary', {}, { timeout: 4000 });
        expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(refOf(view, 'o3'));
        expect(within(summary).getByText('Delivered')).toBeTruthy();
        expect(within(summary).getByText(/kobby\.tetteh/)).toBeTruthy();
        const payment = screen.getByTestId('order-payment');
        expect(within(payment).getByText('Payment held')).toBeTruthy();
        expect(within(payment).queryByText(/HELD|SATISFIED/)).toBeNull();
        const timeline = screen.getByTestId('order-timeline');
        expect(within(timeline).getByText('Handed over')).toBeTruthy();
        expect(within(timeline).getByText('Completed')).toBeTruthy();
        expect(within(timeline).getAllByText('Not yet')).toHaveLength(1);
        expect(screen.getByTestId('order-release').textContent).toMatch(/released to the store/);
      });

      it('shows a cedi order in cedis, paid in cash with no escrow', async () => {
        mountPage(OrderDetail, DETAIL('o28'));
        expect((await screen.findByTestId('order-total', {}, { timeout: 4000 })).textContent).toBe('GH₵ 120.00');
        expect(within(screen.getByTestId('order-payment')).getByText(/Paid in cash/)).toBeTruthy();
        // Its lines, in cedis like the order.
        const lines = screen.getAllByTestId('order-line');
        expect(lines).toHaveLength(2);
        expect(lines[0].textContent).toMatch(/1× Jollof rice with grilled chicken/);
        expect(lines[0].textContent).toContain('GH₵ 95.00');
        expect(screen.getByTestId('order-lines').textContent).not.toContain('$');
      });

      it('shows the lines the server sends with an order, each with its quantity, note and amounts', async () => {
        mountPage(OrderDetail, DETAIL('o3'));
        const lines = within(await screen.findByTestId('order-lines', {}, { timeout: 4000 })).getAllByTestId('order-line');
        expect(lines.map((l) => l.textContent.split('≈')[0])).toEqual([
          '2× Jollof rice with grilled chickenOne without pepper', '2× Banku and tilapia', '5× Kelewele',
        ]);
        expect(lines[1].textContent).toContain('≈ GH₵ 80.00');
        expect(lines[1].textContent).toContain('≈ GH₵ 160.00');
        expect(lines[1].textContent).not.toContain('$');
      });

      it('a single-product order has no lines and shows no empty list', async () => {
        mountPage(OrderDetail, DETAIL('o4'));
        await screen.findByTestId('order-summary', {}, { timeout: 4000 });
        expect(screen.queryByTestId('order-lines')).toBeNull();
      });

      it('tells a missing order apart from a failed load', async () => {
        const missing = mountPage(OrderDetail, DETAIL('zzz'));
        expect(await screen.findByText('Order not found', {}, { timeout: 4000 })).toBeTruthy();
        expect(screen.queryByText(/could not be loaded/i)).toBeNull();
        expect(askedWith('GET', '/api/business/orders/zzz')).toBe(true);
        missing.unmount();

        mountPage(OrderDetail, { ...DETAIL('o3'), fail: 'order-detail' });
        const failed = await screen.findByTestId('order-failed', {}, { timeout: 4000 });
        expect(failed.textContent).toMatch(/This order could not be loaded just now/);
        expect(screen.queryByText('Order not found')).toBeNull();
      });

      it('marks a paid order delivered with PATCH .../delivered and its notes', async () => {
        mountPage(OrderDetail, DETAIL('o7'));
        await screen.findByTestId('order-summary', {}, { timeout: 4000 });
        const sent = recordBodies();
        fireEvent.click(screen.getByText('Edit'));
        fireEvent.change(screen.getByPlaceholderText('Enter courier, tracking link, dispatch timestamps, etc.'), { target: { value: 'Rider Kojo, 14:05' } });
        fireEvent.click(screen.getByText('Save and mark delivered'));
        await waitFor(() => expect(askedWith('PATCH', '/api/business/orders/o7/delivered')).toBe(true));
        expect(sent.find((s) => s.method === 'PATCH').body).toEqual({ deliveryNotes: 'Rider Kojo, 14:05' });
        await waitFor(() => expect(within(screen.getByTestId('order-summary')).getByText('Delivered')).toBeTruthy());
        expect(screen.queryByText('Mark as delivered')).toBeNull();
      });

      it.each([['money=closed', ''], ['', 'config']])('offers no refund when the server does not run it (%s) or does not say (%s)', async (extra, fail) => {
        mountPage(OrderDetail, { ...DETAIL('o12'), extra, fail });
        await screen.findByTestId('order-payment', {}, { timeout: 4000 });
        await waitFor(() => expect(asked('/api/config/money-actions')).toBe(true));
        expect(screen.queryByRole('button', { name: /^Refund$/ })).toBeNull();
      });

      it('a refund raises a dispute with the reason, and says so', async () => {
        mountPage(OrderDetail, DETAIL('o12'));
        await screen.findByTestId('order-payment', {}, { timeout: 4000 });
        const sent = recordBodies();
        fireEvent.click(await screen.findByRole('button', { name: /^Refund$/ }));
        const confirm = await screen.findByRole('button', { name: /Raise the dispute/ });
        expect(confirm.disabled).toBe(true);
        fireEvent.change(screen.getByLabelText('Why are you refunding it?'), { target: { value: 'Out of stock' } });
        fireEvent.click(confirm);
        await waitFor(() => expect(askedWith('POST', '/api/business-os/orders/o12/refund')).toBe(true));
        expect(sent.find((s) => s.method === 'POST').body).toEqual({ reason: 'Out of stock' });
        await waitFor(() => expect(within(screen.getByTestId('order-payment')).getByText('In dispute')).toBeTruthy());
      });
    });

    // ── (f) pickup and delivery: steps and handover ──────────────────────────
    // e2e/standin/commerce.js shop rows: s1 new pickup, pay at the store, GH₵ 1,850.00;
    // s2 accepted delivery, paid, to 12 Oxford St; s3 ready pickup, paid, kept in USDC (no amount).
    // The stand-in's pickup code is 246810.
    describe('pickup and delivery', () => {
      const panel = () => screen.findByTestId('shop-orders-panel', {}, { timeout: 4000 });
      const tile = (id) => screen.findByTestId(`shop-order-${id}`, {}, { timeout: 4000 });

      it('lays the store orders out by step, with pickup or delivery, payment and the address', async () => {
        mountPage(Orders, { route: '/orders' });
        await panel();
        const s1 = await tile('s1');
        expect(within(s1).getByText('Pickup')).toBeTruthy();
        expect(within(s1).getByText('Pay at the store')).toBeTruthy();
        expect(within(s1).getByText('GH₵ 1,850.00')).toBeTruthy();
        expect(within(screen.getByRole('region', { name: 'New' })).getByTestId('shop-order-s1')).toBeTruthy();
        const s2 = screen.getByTestId('shop-order-s2');
        expect(within(s2).getByText('Delivery')).toBeTruthy();
        expect(s2.textContent).toContain('12 Oxford St, Osu, Accra');
        expect(within(screen.getByRole('region', { name: 'Accepted' })).getByTestId('shop-order-s2')).toBeTruthy();
        // A USDC-kept order shows no dollar figure to the merchant.
        expect(screen.getByTestId('shop-order-s3').textContent).not.toMatch(/\$|USDC/);
        expect(asked('/api/business-os/shop/orders?view=open')).toBe(true);
      });

      it('shows an order nobody has accepted until somebody answers, with the sound off or on', async () => {
        // A device that showed the board before, with nothing on it then.
        const key = seenKey('orders', 'biz-1');
        forgetSeen();
        window.localStorage.setItem(key, JSON.stringify({ ids: [], since: null }));
        mountPage(Orders, { route: '/orders' });
        await tile('s1');
        const notice = await screen.findByTestId('new-order-notice', {}, { timeout: 4000 });
        expect(notice).toHaveTextContent('ORD-SHOP-1, pickup');
        // Accepted and ready orders are not new, though their payment is in.
        expect(notice).not.toHaveTextContent('ORD-SHOP-2');
        expect(notice).not.toHaveTextContent('ORD-SHOP-3');
        expect(screen.getByTestId('shop-order-s1')).toHaveAttribute('data-new', 'true');
        expect(screen.getByTestId('order-sound-state')).toBeTruthy();
        fireEvent.click(within(notice).getByRole('button', { name: 'Got it' }));
        expect(screen.queryByTestId('new-order-notice')).toBeNull();
        expect(screen.getByTestId('shop-order-s1')).not.toHaveAttribute('data-new');
      });

      it('saves an accepted delivery choice with the previous service and checks the reply before closing', async () => {
        mountPage(Orders, { route: '/orders' });
        const delivery = await tile('s2');
        const house = { kind: 'IN_HOUSE' };
        const rider = { kind: 'COURIER', name: 'Swift' };
        const order = { id: 's2', fulfilment: 'DELIVERY', canHandOver: true, courierOptions: [house, rider], courier: house };
        const load = vi.spyOn(shopOrders, 'one').mockResolvedValue({ success: true, order });
        const save = vi.spyOn(shopOrders, 'chooseCourier')
          .mockResolvedValueOnce({ success: true, order })
          .mockResolvedValueOnce({ success: true, order: { ...order, courier: rider } });
        try {
          expect(within(await tile('s3')).queryByText('Choose delivery service')).toBeNull();
          fireEvent.click(within(delivery).getByText('Choose delivery service'));
          expect((await screen.findByLabelText('Store delivery')).checked).toBe(true);
          expect(screen.getByText('Save choice').closest('button').disabled).toBe(true);
          fireEvent.click(screen.getByLabelText(/Swift/));
          fireEvent.click(screen.getByText('Save choice'));
          await screen.findByText(/delivery choice was not confirmed/);
          expect(save).toHaveBeenCalledWith('s2', rider, house, null, 'biz-1');
          fireEvent.click(screen.getByText('Reload order'));
          fireEvent.click(await screen.findByLabelText(/Swift/));
          fireEvent.click(screen.getByText('Save choice'));
          await waitFor(() => expect(screen.queryByText('Save choice')).toBeNull());
          expect(save).toHaveBeenCalledTimes(2);
        } finally {
          save.mockRestore();
          load.mockRestore();
        }
      });

      it('only presents configured services and reloads after a competing decision', async () => {
        mountPage(Orders, { route: '/orders' });
        const delivery = await tile('s2');
        const rider = { kind: 'COURIER', name: 'Swift' };
        const order = { id: 's2', fulfilment: 'DELIVERY', canHandOver: true, courierOptions: [rider], courier: null };
        const load = vi.spyOn(shopOrders, 'one').mockResolvedValueOnce({ success: true, order })
          .mockResolvedValueOnce({ success: true, order: { ...order, courierOptions: [] } });
        const save = vi.spyOn(shopOrders, 'chooseCourier').mockRejectedValueOnce(new Error('Delivery changed.'));
        try {
          fireEvent.click(within(delivery).getByText('Choose delivery service'));
          fireEvent.click(await screen.findByLabelText(/Swift/));
          expect(screen.queryByLabelText('Store delivery')).toBeNull();
          fireEvent.click(screen.getByText('Save choice'));
          await screen.findByText('Delivery changed.');
          expect(save).toHaveBeenCalledWith('s2', rider, null, null, 'biz-1');
          fireEvent.click(screen.getByText('Reload order'));
          await screen.findByText(/No delivery services are enabled/);
          expect(screen.queryByText('Save choice')).toBeNull();
        } finally {
          save.mockRestore();
          load.mockRestore();
        }
      });

      const swift = { kind: 'COURIER', name: 'Swift' };
      const readyDelivery = (courier, courierOptions) => ({
        id: 's2', fulfilment: 'DELIVERY', canHandOver: true, stage: 'PACKED',
        nextStages: ['OUT_FOR_DELIVERY'], courier, courierOptions,
      });
      async function openDispatch() {
        mountPage(Orders, { route: '/orders' });
        const sent = recordBodies();
        fireEvent.click(within(await tile('s2')).getByText('Mark packed'));
        fireEvent.click(await screen.findByText('Send out'));
        return sent;
      }

      it('explicitly confirms null on a legacy dispatch without changing earlier steps', async () => {
        const load = vi.spyOn(shopOrders, 'one').mockResolvedValue({ success: true, order: readyDelivery(null, []) });
        try {
          const sent = await openDispatch();
          const stages = () => sent.filter(row => row.url.includes('/s2/stage')).map(row => row.body);
          const confirm = await screen.findByText('Confirm dispatch');
          expect(stages()).toEqual([{ stage: 'PACKED' }]);
          fireEvent.click(confirm);
          await screen.findByText('Out for delivery');
          expect(stages()).toEqual([{ stage: 'PACKED' }, { stage: 'OUT_FOR_DELIVERY', expectedCourier: null, expectedDeliveryFeeVersion: null }]);
          expect(within(await tile('s2')).queryByText('Choose delivery service')).toBeNull();
        } finally { load.mockRestore(); }
      });

      it.each([null, { kind: 'IN_HOUSE' }])('requires an available assignment before dispatch (%j)', async courier => {
        const load = vi.spyOn(shopOrders, 'one').mockResolvedValue({ success: true, order: readyDelivery(courier, [swift]) });
        try {
          const sent = await openDispatch();
          await screen.findByText(/Choose an available delivery service/);
          expect(screen.queryByText('Confirm dispatch')).toBeNull();
          expect(sent.filter(row => row.url.includes('/s2/stage'))).toHaveLength(1);
        } finally { load.mockRestore(); }
      });

      it('submits the reviewed courier and requires reload after a conflicting confirmation', async () => {
        const load = vi.spyOn(shopOrders, 'one').mockResolvedValueOnce({ success: true, order: readyDelivery(swift, [swift]) })
          .mockResolvedValueOnce({ success: true, order: readyDelivery(null, [swift]) });
        try {
          const sent = await openDispatch();
          await screen.findByText(/with Swift/);
          fireEvent.click(screen.getByText('Confirm dispatch'));
          // The stand-in returned an order without the courier we confirmed.
          const reload = await screen.findByText('Reload order');
          expect(sent.filter(row => row.url.includes('/s2/stage')).at(-1).body)
            .toEqual({ stage: 'OUT_FOR_DELIVERY', expectedCourier: swift, expectedDeliveryFeeVersion: null });
          expect(screen.queryByText('Confirm dispatch')).toBeNull();
          fireEvent.click(reload);
          await screen.findByText(/Choose an available delivery service/);
          expect(load).toHaveBeenCalledTimes(2);
        } finally { load.mockRestore(); }
      });

      it('moves an order one step forward', async () => {
        mountPage(Orders, { route: '/orders' });
        const s1 = await tile('s1');
        const sent = recordBodies();
        fireEvent.click(within(s1).getByRole('button', { name: 'Accept' }));
        await waitFor(() => expect(askedWith('POST', '/api/business-os/shop/orders/s1/stage')).toBe(true));
        expect(sent.find((x) => x.url.includes('/s1/stage')).body).toEqual({ stage: 'ACCEPTED' });
        await waitFor(() => expect(within(screen.getByRole('region', { name: 'Accepted' })).getByTestId('shop-order-s1')).toBeTruthy());
      });

      it('takes a wrong tap one step back, naming the step it saw', async () => {
        mountPage(Orders, { route: '/orders' });
        const s3 = await tile('s3');
        const sent = recordBodies();
        fireEvent.click(within(s3).getByRole('button', { name: 'Back to packed' }));
        await waitFor(() => expect(askedWith('POST', '/api/business-os/shop/orders/s3/stage/back')).toBe(true));
        expect(sent.find((x) => x.url.includes('/stage/back')).body).toEqual({ from: 'READY' });
        await waitFor(() => expect(within(screen.getByRole('region', { name: 'Packed' })).getByTestId('shop-order-s3')).toBeTruthy());
        // Nobody has accepted s1, so there is no step to go back from.
        expect(within(screen.getByTestId('shop-order-s1')).queryByRole('button', { name: /^Back to/ })).toBeNull();
      });

      it('cancels an order with a reason, never one whose money Azaman holds', async () => {
        mountPage(Orders, { route: '/orders' });
        const s1 = await tile('s1');
        expect(within(screen.getByTestId('shop-order-s2')).queryByRole('button', { name: 'Cancel order' })).toBeNull();
        const sent = recordBodies();
        fireEvent.click(within(s1).getByRole('button', { name: 'Cancel order' }));
        const dialog = within(await screen.findByRole('dialog'));
        const go = dialog.getByRole('button', { name: 'Cancel the order' });
        expect(go.disabled).toBe(true);
        fireEvent.click(dialog.getByRole('button', { name: 'Sold out' }));
        fireEvent.click(go);
        await waitFor(() => expect(askedWith('POST', '/api/business-os/shop/orders/s1/cancel')).toBe(true));
        expect(sent.find((x) => x.url.includes('/s1/cancel')).body).toEqual({ reason: 'Sold out' });
        await waitFor(() => expect(screen.queryByTestId('shop-order-s1')).toBeNull());
      });

      it('says what has to be given back when a paid order is cancelled, and asks who packs one without a branch', async () => {
        mountPage(Orders, { route: '/orders', extra: 'shoporders=paid' });
        const s4 = await tile('s4');
        expect(within(s4).getByText('Paid to you')).toBeTruthy();
        fireEvent.click(within(s4).getByRole('button', { name: 'Choose' }));
        const branch = within(await screen.findByRole('dialog'));
        await waitFor(() => expect(branch.getAllByRole('option').length).toBeGreaterThan(1));
        fireEvent.change(branch.getByLabelText('Branch'), { target: { value: 'loc-1' } });
        fireEvent.click(branch.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(within(screen.getByTestId('shop-order-s4')).queryByText(/Nobody said which branch/)).toBeNull());
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        fireEvent.click(within(screen.getByTestId('shop-order-s4')).getByRole('button', { name: 'Cancel order' }));
        const dialog = within(await screen.findByRole('dialog'));
        fireEvent.change(dialog.getByLabelText('Why?'), { target: { value: 'The last one was broken' } });
        fireEvent.click(dialog.getByRole('button', { name: 'Cancel the order' }));
        expect((await screen.findByTestId('cancel-money')).textContent).toContain('GH₵ 320.00');
        expect(screen.getByRole('link', { name: 'Open Payments to check' }).getAttribute('href')).toBe('/payments');
      });

      it('answers what a customer says is wrong, then books what was handed out instead by its size', async () => {
        mountPage(Orders, { route: '/orders', extra: 'problems=1' });
        const card = within(await screen.findByTestId('order-problems', {}, { timeout: 4000 }));
        const pr1 = within(card.getByTestId('problem-pr1'));
        expect(pr1.getByText('It is the wrong item')).toBeTruthy();
        const sent = recordBodies();
        fireEvent.click(pr1.getByRole('button', { name: 'Answer' }));
        fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Send the answer' }));
        await waitFor(() => expect(askedWith('POST', '/shop/problems/pr1/answer')).toBe(true));
        expect(sent.find((x) => x.url.includes('/pr1/answer')).body).toEqual({ answer: 'EXCHANGE' });
        // The goods follow: one came back, a black one went out.
        fireEvent.click(await screen.findByRole('button', { name: /One more: Clear case/ }));
        fireEvent.click(await screen.findByRole('button', { name: 'Clear case' }));
        const change = screen.getByRole('button', { name: 'Change my stock' });
        expect(change.disabled).toBe(true);
        fireEvent.change(screen.getByLabelText('Size of Clear case'), { target: { value: 'Black' } });
        fireEvent.click(change);
        await waitFor(() => expect(askedWith('POST', '/shop/problems/pr1/goods')).toBe(true));
        expect(sent.find((x) => x.url.includes('/pr1/goods')).body).toEqual({
          back: [{ itemId: 'i9', quantity: 1 }], given: [{ productId: 'p2', quantity: 1, size: 'Black' }],
        });
      });

      it('gives money back only by somebody who may, and only as cedis', async () => {
        const view = mountPage(Orders, { route: '/orders', extra: 'problems=1' });
        fireEvent.click(within(await screen.findByTestId('problem-pr2', {}, { timeout: 4000 })).getByRole('button', { name: 'Answer' }));
        const dialog = within(await screen.findByRole('dialog'));
        const send = dialog.getByRole('button', { name: 'Send the answer' });
        fireEvent.change(dialog.getByLabelText('How much, in cedis'), { target: { value: '12.345' } });
        expect(send.disabled).toBe(true);
        fireEvent.change(dialog.getByLabelText('How much, in cedis'), { target: { value: '120' } });
        expect(send.disabled).toBe(false);
        view.unmount();
        mountPage(Orders, { route: '/orders', as: 'staff', rights: 'orders.view,orders.manage', extra: 'problems=1' });
        fireEvent.click(within(await screen.findByTestId('problem-pr2', {}, { timeout: 4000 })).getByRole('button', { name: 'Answer' }));
        expect(within(await screen.findByRole('dialog')).queryByText('Money back')).toBeNull();
      });

      it('shows no "something is wrong" card when nothing is', async () => {
        mountPage(Orders, { route: '/orders' });
        await tile('s1');
        expect(screen.queryByTestId('order-problems')).toBeNull();
      });

      it('hands over only with the right code, and asks for the payment at the store', async () => {
        mountPage(Orders, { route: '/orders' });
        const s1 = await tile('s1');
        fireEvent.click(within(s1).getByRole('button', { name: /Hand over/ }));
        const code = await screen.findByTestId('handover-code');
        const give = () => within(screen.getByRole('dialog')).getByRole('button', { name: /^Hand over$/ });
        fireEvent.change(code, { target: { value: '1234' } });
        expect(give().disabled).toBe(true);
        fireEvent.change(code, { target: { value: '111 111' } });
        // Paid at the store: not until the payment is ticked.
        expect(give().disabled).toBe(true);
        fireEvent.click(screen.getByTestId('handover-collected'));
        fireEvent.click(give());
        expect((await screen.findByRole('alert')).textContent).toMatch(/does not match/);
        fireEvent.change(code, { target: { value: '246810' } });
        fireEvent.click(give());
        await waitFor(() => expect(screen.queryByTestId('shop-order-s1')).toBeNull());
      });

      it('a scanned QR opens that order ready to hand over', async () => {
        mountPage(Orders, { route: '/orders' });
        await tile('s3');
        fireEvent.change(screen.getByTestId('shop-scan'), { target: { value: 'azaman-pickup:v1:s3:246810' } });
        fireEvent.submit(screen.getByTestId('shop-scan').closest('form'));
        const code = await screen.findByTestId('handover-code');
        expect(code.value).toBe('azaman-pickup:v1:s3:246810');
        expect(screen.queryByTestId('handover-collected')).toBeNull(); // paid already
        fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^Hand over$/ }));
        await waitFor(() => expect(askedWith('POST', '/api/business-os/shop/orders/s3/handover')).toBe(true));
        await waitFor(() => expect(screen.queryByTestId('shop-order-s3')).toBeNull());
      });

      it('lets the store choose two different courier services', async () => {
        mountPage(Orders, { route: '/orders' });
        await panel();
        fireEvent.click(await screen.findByText('Delivery services'));
        fireEvent.change(screen.getByLabelText('Primary courier'), { target: { value: 'First' } });
        fireEvent.change(screen.getByLabelText('Backup courier'), { target: { value: 'first' } });
        const save = screen.getByText('Save delivery services').closest('button');
        expect(save.disabled).toBe(true);
        fireEvent.change(screen.getByLabelText('Backup courier'), { target: { value: 'Second' } });
        expect(save.disabled).toBe(false);
        fireEvent.click(save);
        await waitFor(() => expect(askedWith('PATCH', '/api/business-os/shop/fulfilment-settings')).toBe(true));
      });

      it.each([
        { inHouse: true, couriers: ['Second', 'First'] },
        { inHouse: false, couriers: ['First', 'Second'] },
        { inHouse: true },
      ])('preserves the draft when the server returns a different plan %j', async (deliveryPlan) => {
        mountPage(Orders, { route: '/orders' });
        await panel();
        fireEvent.click(await screen.findByText('Delivery services'));
        fireEvent.change(screen.getByLabelText('Primary courier'), { target: { value: 'First' } });
        fireEvent.change(screen.getByLabelText('Backup courier'), { target: { value: 'Second' } });
        const save = vi.spyOn(shopOrders, 'saveSettings').mockResolvedValueOnce({
          success: true, options: { pickup: true, delivery: true, deliveryPlan },
        });
        try {
          fireEvent.click(screen.getByText('Save delivery services'));
          await screen.findByText(/store did not confirm these settings/);
          expect(screen.getByLabelText('Primary courier').value).toBe('First');
          expect(screen.getByLabelText('Backup courier').value).toBe('Second');
          fireEvent.click(screen.getByText('Save delivery services'));
          await waitFor(() => expect(screen.queryByText(/store did not confirm these settings/)).toBeNull());
          await waitFor(() => expect(screen.getByLabelText('Primary courier').disabled).toBe(false));
          expect(save).toHaveBeenCalledTimes(2);
          expect(screen.getByLabelText('Backup courier').value).toBe('Second');
        } finally {
          save.mockRestore();
        }
      });

      it('keeps the confirmed switches when a delivery change comes back stale', async () => {
        mountPage(Orders, { route: '/orders' });
        await panel();
        const delivery = await screen.findByRole('switch', { name: /Delivery/ });
        const save = vi.spyOn(shopOrders, 'saveSettings').mockResolvedValueOnce({
          success: true, options: { pickup: false, delivery: true },
        });
        try {
          fireEvent.click(delivery);
          await screen.findByText(/store did not confirm these settings/);
          expect(save).toHaveBeenCalledWith({ delivery: false });
          expect(screen.getByRole('switch', { name: /Pickup/ }).getAttribute('aria-checked')).toBe('true');
          expect(delivery.getAttribute('aria-checked')).toBe('true');
        } finally {
          save.mockRestore();
        }
      });

      it('the store switches pickup or delivery, never both off', async () => {
        mountPage(Orders, { route: '/orders' });
        await panel();
        const delivery = await screen.findByRole('switch', { name: /Delivery/ }, { timeout: 4000 }).catch(() => null)
          || (await screen.findAllByRole('switch'))[1];
        fireEvent.click(delivery);
        await waitFor(() => expect(askedWith('PATCH', '/api/business-os/shop/fulfilment-settings')).toBe(true));
        await waitFor(() => expect(screen.getAllByRole('switch')[1].getAttribute('aria-checked')).toBe('false'));
        fireEvent.click(screen.getAllByRole('switch')[0]);
        await waitFor(() => expect(screen.getAllByRole('switch')[0].getAttribute('aria-checked')).toBe('true'));
      });

      it('someone who may only read sees the steps but no buttons and no switches', async () => {
        mountPage(Orders, { route: '/orders', as: 'staff', rights: 'orders.view' });
        const s1 = await tile('s1');
        expect(within(s1).queryByRole('button')).toBeNull();
        expect(within(await tile('s2')).queryByText('Choose delivery service')).toBeNull();
        expect(screen.queryByTestId('shop-scan')).toBeNull();
        expect(screen.queryAllByRole('switch')).toHaveLength(0);
      });
    });

    // ── (e) admin view ───────────────────────────────────────────────────────
    describe('admin view', () => {
      it('shows the refusals and never asks for the order feed', async () => {
        const list = mountPage(Orders, { route: '/orders', as: 'admin' });
        expect((await screen.findByTestId('orders-owner-only-kpis')).textContent).toMatch(/only the owner sees this/);
        await new Promise((r) => setTimeout(r, 50));
        expect(asked('/api/business/orders')).toBe(false);
        expect(screen.queryByText(/No orders/)).toBeNull();
        list.unmount();

        mountPage(OrderDetail, { ...DETAIL('o3'), as: 'admin' });
        expect((await screen.findByTestId('order-detail-owner-only')).textContent).toMatch(/only the owner sees this/);
        await new Promise((r) => setTimeout(r, 50));
        expect(asked('/api/business/orders')).toBe(false);
      });
    });
  });
}

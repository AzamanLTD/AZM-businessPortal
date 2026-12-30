import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import * as api from '@/lib/api';
import Orders from '@/pages/Orders';
import { dispatchAllowed, feeAmount, handoverAllowed } from '@/components/shop/DeliveryFee';
import { mountPage, stubBrowser } from './commerce/harness';

const rider = { kind: 'COURIER', name: 'Swift' };
const house = { kind: 'IN_HOUSE' };
const fee = (status, extra) => ({
  version: 3, amountGhs: '12.50', courier: rider, status,
  expiresAt: '2030-01-02T12:00:00Z', ...extra,
});
const delivery = {
  id: 's2', orderRef: 'ORD-2', title: 'Sandals', customer: { id: 152 },
  stage: 'PACKED', fulfilment: 'DELIVERY', payment: 'AT_STORE', currency: 'GHS', amount: '40.00',
  nextStages: ['OUT_FOR_DELIVERY'], canHandOver: true, courier: rider,
};
const details = { ...delivery, courierOptions: [rider, house], canOfferDeliveryFee: true };

async function tile({ order = {}, fresh = {}, session = {} } = {}) {
  vi.spyOn(api.shopOrders, 'list').mockResolvedValue({ success: true, orders: [{ ...delivery, ...order }] });
  vi.spyOn(api.shopOrders, 'one').mockResolvedValue({ success: true, order: { ...details, ...order, ...fresh } });
  mountPage(Orders, { route: '/orders', ...session });
  return within(await screen.findByTestId('shop-order-s2'));
}

async function submitCode(card) {
  fireEvent.click(card.getByText('Hand over'));
  const modal = within(await screen.findByRole('dialog'));
  fireEvent.change(modal.getByTestId('handover-code'), { target: { value: '246810' } });
  fireEvent.click(modal.getByTestId('handover-collected'));
  fireEvent.click(modal.getByRole('button', { name: 'Hand over' }));
  return modal;
}

describe('Pickup and delivery handover recovery', () => {
  beforeAll(stubBrowser);
  afterEach(() => vi.restoreAllMocks());

  it.each(['PICKUP', 'DELIVERY'])('keeps a locked %s off the scanner and the order button', async fulfilment => {
    const card = await tile({ order: { fulfilment, pickupLocked: true } });
    expect(card.getByText(/Ask the customer to get a new code/)).toBeTruthy();
    expect(card.queryByText('Hand over')).toBeNull();
    const scan = screen.getByTestId('shop-scan');
    fireEvent.change(scan, { target: { value: 'azaman-pickup:v1:s2:246810' } });
    fireEvent.submit(scan.closest('form'));
    expect(scan).toHaveValue('');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('retires a scan and collection confirmation when another desk locks the order', async () => {
    const board = pickupLocked => ({ success: true, orders: [{ ...delivery, pickupLocked }] });
    vi.spyOn(api.shopOrders, 'list').mockResolvedValue(board(false));
    const { client } = mountPage(Orders, { route: '/orders' });
    const card = within(await screen.findByTestId('shop-order-s2'));
    const scan = screen.getByTestId('shop-scan');
    fireEvent.change(scan, { target: { value: 'azaman-pickup:v1:s2:246810' } });
    fireEvent.submit(scan.closest('form'));
    expect(await screen.findByTestId('handover-code')).toHaveValue('azaman-pickup:v1:s2:246810');
    fireEvent.click(screen.getByTestId('handover-collected'));
    client.setQueryData(['shop-orders', 'open'], board(true));
    await card.findByText(/Pickup code locked/);
    expect(screen.queryByRole('dialog')).toBeNull();
    client.setQueryData(['shop-orders', 'open'], board(false));
    const button = await card.findByText('Hand over');
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(button);
    expect(await screen.findByTestId('handover-code')).toHaveValue('');
    expect(screen.getByTestId('handover-collected')).not.toBeChecked();
  });

  it('clears a wrong code without requiring a second payment and stops on a lock', async () => {
    const send = vi.spyOn(api.shopOrders, 'handOver')
      .mockRejectedValueOnce({ data: { code: 'PICKUP_CODE_MISMATCH' } })
      .mockRejectedValueOnce({ data: { code: 'PICKUP_LOCKED' } });
    const modal = await submitCode(await tile({ fresh: { pickupLocked: true } }));
    await modal.findByText(/does not match/);
    const input = modal.getByTestId('handover-code');
    expect(input).toHaveValue('');
    expect(modal.getByTestId('handover-collected')).toBeChecked();
    const button = modal.getByRole('button', { name: 'Hand over' });
    expect(button).toBeDisabled();
    fireEvent.change(input, { target: { value: '333333' } });
    fireEvent.click(button);
    await modal.findByText(/Pickup code locked/);
    expect(modal.queryByTestId('handover-code')).toBeNull();
    fireEvent.click(modal.getByText('Check order'));
    await waitFor(() => expect(api.shopOrders.one).toHaveBeenCalledWith('s2', 'biz-1'));
    await waitFor(() => expect(modal.getByText('Check order')).toBeEnabled());
    expect(modal.queryByTestId('handover-code')).toBeNull();
    api.shopOrders.one.mockResolvedValue({ success: true, order: { ...details, pickupLocked: false } });
    fireEvent.click(modal.getByText('Check order'));
    expect(await modal.findByTestId('handover-code')).toHaveValue('');
    expect(modal.getByTestId('handover-collected')).not.toBeChecked();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('freezes a pending write, checks a lost reply by id and never replays the original QR', async () => {
    let reject;
    const send = vi.spyOn(api.shopOrders, 'handOver').mockImplementation(() => new Promise((_, fail) => { reject = fail; }));
    const card = await tile({ fresh: { stage: 'HANDED_OVER', canHandOver: false } });
    const modal = await submitCode(card);
    await waitFor(() => expect(modal.getByTestId('handover-code')).toBeDisabled());
    expect(modal.getByTestId('handover-collected')).toBeDisabled();
    expect(modal.getByText('Not now')).toBeDisabled();
    expect(modal.getByText('Scan with the camera')).toBeDisabled();
    reject(new Error('Connection lost'));
    await modal.findByText(/Handover was not confirmed/);
    fireEvent.click(modal.getByText('Close'));
    const scan = screen.getByTestId('shop-scan');
    fireEvent.change(scan, { target: { value: 'azaman-pickup:v1:s2:246810' } });
    fireEvent.submit(scan.closest('form'));
    expect(screen.queryByTestId('handover-code')).toBeNull();
    fireEvent.click(await screen.findByText('Check order'));
    const review = within(screen.getByRole('dialog'));
    await review.findByText(/Do not release the goods/);
    expect(api.shopOrders.one).toHaveBeenCalledWith('s2', 'biz-1');
    expect(review.queryByTestId('handover-code')).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('rejects a partial handover receipt and rechecks before accepting a fresh code', async () => {
    const send = vi.spyOn(api.shopOrders, 'handOver').mockResolvedValue({
      success: true, order: { id: delivery.id, stage: 'HANDED_OVER' },
    });
    const modal = await submitCode(await tile({ fresh: { pickupLocked: false } }));
    await modal.findByText(/Handover was not confirmed/);
    api.shopOrders.one
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ success: true, order: { ...details, id: 'wrong', pickupLocked: false } })
      .mockResolvedValueOnce({ success: true, order: { ...details, pickupLocked: false, amount: '41.00' } });
    for (const text of [/Could not check/, /Handover was not confirmed/, /order has changed/]) {
      fireEvent.click(modal.getByText('Check order'));
      await modal.findByText(text);
      expect(modal.queryByTestId('handover-code')).toBeNull();
    }
    fireEvent.click(modal.getByText('Check order'));
    expect(await modal.findByTestId('handover-code')).toHaveValue('');
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('Separate rider fees', () => {
  beforeAll(stubBrowser);
  afterEach(() => vi.restoreAllMocks());

  it('preserves pesewas, including an explicit free offer, and rejects ambiguous amounts', () => {
    expect(feeAmount('0')).toBe('0.00');
    expect(feeAmount('0.01')).toBe('0.01');
    expect(feeAmount('999999.9')).toBe('999999.90');
    for (const invalid of ['', null, '9.', '00', '2.222', '1e2', '-2', '1000000', '3,000']) {
      expect(feeAmount(invalid)).toBeNull();
    }
  });

  it.each(['PENDING', 'EXPIRED', 'DECLINED', 'REPLACED'])('blocks dispatch, handover and scanner for %s', async status => {
    const card = await tile({ order: { deliveryFee: fee(status) } });
    expect(card.getByRole('button', { name: 'Send out' })).toBeDisabled();
    expect(card.queryByText('Hand over')).toBeNull();
    const scan = screen.getByTestId('shop-scan');
    fireEvent.change(scan, { target: { value: 'azaman-pickup:v1:s2:246810' } });
    fireEvent.submit(scan.closest('form'));
    expect(screen.queryByText('Pickup code or QR')).toBeNull();
  });

  it('requires dispatch even without a separate fee and keeps all preparation actions available', async () => {
    const card = await tile({ order: { dispatchRequired: true } });
    expect(card.queryByText('Hand over')).toBeNull();
    expect(card.getByText('Send out')).toBeEnabled();
    expect(card.getByText('Change delivery service')).toBeEnabled();
    expect(card.getByText('Propose delivery fee')).toBeEnabled();
    expect(card.getByText('Cancel order')).toBeEnabled();
    const scan = screen.getByTestId('shop-scan');
    fireEvent.change(scan, { target: { value: 'azaman-pickup:v1:s2:246810' } });
    fireEvent.submit(scan.closest('form'));
    expect(screen.queryByTestId('handover-code')).toBeNull();
    expect(handoverAllowed({ ...delivery, dispatchRequired: false, stage: 'OUT_FOR_DELIVERY' })).toBe(true);
    expect(handoverAllowed({ ...delivery, dispatchRequired: 'false' })).toBe(false);
    expect(handoverAllowed(delivery)).toBe(true);
  });

  it('withdraws the reviewed handover when the discount or dispatch requirement changes', async () => {
    const board = (discountGhs, dispatchRequired) => ({
      success: true, orders: [{ ...delivery, discountGhs, dispatchRequired }],
    });
    vi.spyOn(api.shopOrders, 'list').mockResolvedValue(board('10.00', false));
    const { client } = mountPage(Orders, { route: '/orders' });
    const card = within(await screen.findByTestId('shop-order-s2'));
    fireEvent.click(card.getByText('Hand over'));
    fireEvent.change(await screen.findByTestId('handover-code'), { target: { value: '246810' } });
    client.setQueryData(['shop-orders', 'open'], board('12.00', false));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(card.getByText('Hand over'));
    expect(await screen.findByTestId('handover-code')).toHaveValue('');
    client.setQueryData(['shop-orders', 'open'], board('12.00', true));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(card.queryByText('Hand over')).toBeNull();
  });

  it('rechecks the live fee in the dispatch confirmation after the board became stale', async () => {
    const card = await tile({ fresh: { deliveryFee: fee('PENDING') } });
    fireEvent.click(card.getByText('Send out'));
    await screen.findByText(/must approve the fee/);
    expect(screen.queryByText('Confirm dispatch')).toBeNull();
    api.shopOrders.one.mockResolvedValue({ success: true, order: { ...details, deliveryFee: fee('ACCEPTED') } });
    fireEvent.click(screen.getByText('Reload order'));
    expect(await screen.findByText('Confirm dispatch')).toBeTruthy();
  });

  it('keeps the accepted rider fee separate from the payment at handover', async () => {
    const card = await tile({ order: { stage: 'OUT_FOR_DELIVERY', deliveryFee: fee('ACCEPTED'), nextStages: [] } });
    fireEvent.click(card.getByText('Hand over'));
    const modal = within(await screen.findByRole('dialog'));
    expect(modal.getByText(/rider collects this fee separately/)).toBeTruthy();
    expect(modal.getByText(/12\.50 · Swift/)).toBeTruthy();
  });

  it.each([
    ['450.00', '50.00', '400.00', '462.50'],
    ['475.00', '25.00', '450.00', '487.50'],
  ])('uses the net item price %s and keeps the approved fee separate', async (amount, discountGhs, twice, combined) => {
    const card = await tile({ order: {
      amount, discountGhs, stage: 'OUT_FOR_DELIVERY', deliveryFee: fee('ACCEPTED'), nextStages: [],
    } });
    fireEvent.click(card.getByText('Hand over'));
    const modal = within(await screen.findByRole('dialog'));
    expect(card.getByText('Delivery fee · separate from order')).toBeTruthy();
    for (const view of [card, modal]) {
      expect(view.getByText('GH₵ ' + amount, { exact: false })).toBeTruthy();
      expect(view.getByText('Cart discount of GH₵ ' + discountGhs + ' already applied')).toBeTruthy();
      expect(view.getByText(/12\.50 · Swift/)).toBeTruthy();
      expect(view.queryByText('GH₵ ' + twice, { exact: false })).toBeNull();
      expect(view.queryByText('GH₵ ' + combined, { exact: false })).toBeNull();
    }
  });

  it.each([undefined, null, '0.00', '-20.00', '5.501'])('does not invent a saving for %s', async discountGhs => {
    const card = await tile({ order: { discountGhs } });
    expect(card.queryByText(/Cart discount/)).toBeNull();
  });

  it.each([{ discountGhs: '20.00' }, { deliveryFee: fee('ACCEPTED', { amountGhs: '16.00' }) }])(
    'requires a fresh check if the receipt changes the discount or rider fee (%o)', async change => {
      const order = { ...delivery, discountGhs: '10.00', stage: 'OUT_FOR_DELIVERY', deliveryFee: fee('ACCEPTED'), nextStages: [] };
      vi.spyOn(api.shopOrders, 'handOver').mockResolvedValue({
        success: true, order: { ...order, ...change, status: 'COMPLETED', canHandOver: false, stage: 'HANDED_OVER' },
      });
      const modal = await submitCode(await tile({ order }));
      await modal.findByText(/Handover was not confirmed/);
      expect(modal.queryByTestId('handover-code')).toBeNull();
    },
  );

  it('rejects a different QR locally and refuses a receipt for another order', async () => {
    const card = await tile({ order: { stage: 'OUT_FOR_DELIVERY', nextStages: [] } });
    const send = vi.spyOn(api.shopOrders, 'handOver').mockResolvedValue({
      success: true, order: { id: 'wrong', stage: 'HANDED_OVER' },
    });
    fireEvent.click(card.getByText('Hand over'));
    const modal = within(await screen.findByRole('dialog'));
    const input = modal.getByTestId('handover-code');
    fireEvent.click(modal.getByTestId('handover-collected'));
    fireEvent.change(input, { target: { value: 'azaman-pickup:v1:other:246810' } });
    const button = modal.getByRole('button', { name: 'Hand over' });
    expect(button).toBeDisabled();
    expect(send).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: '246810' } });
    fireEvent.click(button);
    await modal.findByText(/Handover was not confirmed/);
    expect(send).toHaveBeenCalledWith('s2', '246810', true, 'biz-1');
  });

  it('requires acceptance against the same service and dispatch before quoted handover', () => {
    const accepted = { ...delivery, deliveryFee: fee('ACCEPTED') };
    expect(dispatchAllowed(accepted)).toBe(true);
    expect(handoverAllowed(accepted)).toBe(false);
    expect(handoverAllowed({ ...accepted, stage: 'OUT_FOR_DELIVERY' })).toBe(true);
    expect(dispatchAllowed({ ...accepted, courier: house })).toBe(false);
    expect(dispatchAllowed({ ...accepted, deliveryFee: fee('ACCEPTED', { amountGhs: null }) })).toBe(false);
    expect(dispatchAllowed(delivery)).toBe(true);
    expect(handoverAllowed(delivery)).toBe(true);
  });

  it('warns before switching an approved service and refuses an unchanged approval', async () => {
    const card = await tile({ order: { deliveryFee: fee('ACCEPTED') } });
    expect(card.queryByText('Review delivery fee')).toBeNull();
    vi.spyOn(api.shopOrders, 'chooseCourier').mockResolvedValue({
      success: true, order: { ...details, courier: house, deliveryFee: fee('ACCEPTED') },
    });
    fireEvent.click(card.getByText('Change delivery service'));
    fireEvent.click(await screen.findByLabelText('Store delivery'));
    expect(screen.getByText(/Changing service cancels this offer/)).toBeTruthy();
    fireEvent.click(screen.getByText('Save choice'));
    expect(await screen.findByText(/delivery choice was not confirmed/)).toBeTruthy();
    expect(api.shopOrders.chooseCourier).toHaveBeenCalledWith('s2', house, rider, 3, 'biz-1');
  });

  it('binds dispatch to the workplace and the fee in the detailed review', async () => {
    const card = await tile({ fresh: { deliveryFee: fee('ACCEPTED', { version: 7 }) } });
    const send = vi.spyOn(api.shopOrders, 'moveStage').mockRejectedValue(new Error('Fee changed'));
    fireEvent.click(card.getByText('Send out'));
    fireEvent.click(await screen.findByText('Confirm dispatch'));
    await screen.findByText('Reload order');
    expect(send).toHaveBeenCalledWith('s2', 'OUT_FOR_DELIVERY', rider, 7, 'biz-1');
    expect(screen.queryByText('Confirm dispatch')).toBeNull();
  });

  it('cannot cancel a fee when the detailed review omits the version', async () => {
    const card = await tile({ fresh: { deliveryFee: fee('PENDING', { version: null }) } });
    fireEvent.click(card.getByText('Change delivery service'));
    await screen.findByText(/Delivery choices are unavailable/);
    expect(screen.queryByText('Save choice')).toBeNull();
  });

  it('sends the fresh version and exact rider amount and closes only after server confirmation', async () => {
    const card = await tile({ fresh: { deliveryFee: fee('DECLINED') } });
    let confirm;
    const post = vi.spyOn(api, 'request').mockImplementation(() => new Promise(resolve => { confirm = resolve; }));
    fireEvent.click(card.getByText('Propose delivery fee'));
    const input = await screen.findByLabelText('Rider fee (GH₵)');
    expect(screen.getByText('Send for approval').closest('button')).toBeDisabled();
    fireEvent.change(input, { target: { value: '8.7' } });
    fireEvent.click(screen.getByText('Send GH₵ 8.70 for approval'));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    const [url, options] = post.mock.calls[0];
    expect(url).toBe('/api/business-os/shop/orders/s2/delivery-fee');
    expect(options.method).toBe('POST');
    expect(options.headers['x-azaman-business']).toBe('biz-1');
    expect(api.shopOrders.one).toHaveBeenCalledWith('s2', 'biz-1');
    expect(JSON.parse(options.body)).toEqual({ version: 3, courier: rider, amountGhs: '8.70' });
    expect(input).toBeDisabled();
    confirm({ success: true, orderId: 's2', fee: fee('PENDING', { version: 4, amountGhs: '8.70' }) });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('requires fresh review after an unexpected reply before trying again', async () => {
    const card = await tile();
    const post = vi.spyOn(api, 'request').mockResolvedValue({ success: true, orderId: 's2', fee: fee('PENDING', { version: 1, courier: house }) });
    fireEvent.click(card.getByText('Propose delivery fee'));
    fireEvent.change(await screen.findByLabelText('Rider fee (GH₵)'), { target: { value: '12.50' } });
    fireEvent.click(screen.getByText('Send GH₵ 12.50 for approval'));
    await screen.findByText(/offer was not confirmed/);
    expect(post).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('Reload order'));
    expect(await screen.findByLabelText('Rider fee (GH₵)')).toHaveValue('');
  });

  it('respects the current permission and server eligibility', async () => {
    const card = await tile({ fresh: { canOfferDeliveryFee: false } });
    fireEvent.click(card.getByText('Propose delivery fee'));
    await screen.findByText(/not eligible for a delivery offer/);
    expect(screen.queryByLabelText('Rider fee (GH₵)')).toBeNull();
  });

  it('does not offer edits to read-only staff', async () => {
    const card = await tile({ session: { as: 'staff', rights: 'orders.view' } });
    expect(card.queryByText('Propose delivery fee')).toBeNull();
    expect(card.queryByText('Send out')).toBeNull();
  });
});

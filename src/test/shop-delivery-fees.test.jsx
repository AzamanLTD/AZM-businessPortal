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

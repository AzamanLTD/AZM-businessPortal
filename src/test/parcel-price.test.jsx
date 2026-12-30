import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LazyMotion, domAnimation } from 'motion/react';
import { AuthContext } from '@/lib/AuthContext';
import { usePermission } from '@/hooks/usePermission';
import * as api from '@/lib/apiCore';
import { cargoApi } from '@/lib/marketplaceApi';
import { saveParcelPrice } from '@/lib/parcelStep';
import { toast } from '@/lib/toast';
import ParcelPrice from '@/components/transit/ParcelPrice';
import WaybillLookup from '@/components/transit/WaybillLookup';

vi.mock('@/hooks/usePermission', () => ({ usePermission: vi.fn() }));
vi.mock('@/lib/toast', () => ({ toast: { go: vi.fn() } }));

const before = {
  id: 'p1', businessProfileId: 'station', transitTripId: 'route', waybillNumber: 'W-1',
  status: 'LOADED', priceGhs: null, description: 'Books', updatedAt: '2026-11-01T10:00:00.000Z',
};
const priced = { ...before, updatedAt: '2026-11-01T10:00:00.001Z', priceGhs: '25.00' };
const saved = vi.fn();
const button = name => screen.getByRole('button', { name });
const write = (amount = '25') => {
  fireEvent.click(button('Set the price of Books'));
  fireEvent.change(screen.getByLabelText('Price (GHS)'), { target: { value: amount } });
  fireEvent.click(button('Save price'));
};
const page = ({ parcel = before, userId = 'worker', businessId = 'station', isAdminView = false } = {}) => (
  <AuthContext.Provider value={{ user: { id: userId }, bizProfile: { id: businessId }, isAdminView }}>
    <LazyMotion features={domAnimation}>
      <ParcelPrice parcel={parcel} businessId={businessId} mayManage onSaved={saved} />
    </LazyMotion>
  </AuthContext.Provider>
);

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(cargoApi, 'setPrice').mockResolvedValue({ success: true, parcel: priced });
  vi.spyOn(cargoApi, 'openParcel').mockResolvedValue({ success: true, parcel: priced });
  usePermission.mockReturnValue({ status: 'resolved', hasPermission: key => key === 'transit.cargo.manage' });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('pins the station on parcel reads, intake, refusals and price revisions', async () => {
  cargoApi.setPrice.mockRestore();
  const send = vi.spyOn(api, 'request').mockResolvedValue({ success: true });
  const review = { expectedTripId: before.transitTripId, expectedUpdatedAt: before.updatedAt };
  await cargoApi.requests('route', null, 'station');
  await cargoApi.create({ description: 'Books' }, 'station');
  await cargoApi.declineRequest('r1', 'Closed', 'station');
  await cargoApi.setPrice('p1', '25', 'station', review);
  expect(send).toHaveBeenCalledTimes(4);
  for (const [, options] of send.mock.calls) expect(options.headers['x-azaman-business']).toBe('station');
  expect(JSON.parse(send.mock.calls[3][1].body)).toEqual({ priceGhs: '25', ...review });
});

it('only cargo managers see price history and the dialog discards it on loss of permission', async () => {
  const parcel = { ...priced, waybillNumber: 'W-6AB9CD' };
  const history = [
    { step: 'CREATED', by: 'Agent' }, { step: 'PRICE_RECORDED', by: 'Supervisor' },
    { step: 'PRICE_CHANGED', by: 'Manager', note: 'Private price details' },
  ];
  vi.spyOn(api, 'request').mockImplementation(async path => path.includes('?waybill=')
    ? { success: true, parcels: [parcel] } : { success: true, parcel, history });
  const view = mayManage => <LazyMotion features={domAnimation}>
    <WaybillLookup businessId="station" mayManage={mayManage} />
  </LazyMotion>;
  const find = async () => {
    fireEvent.change(screen.getByLabelText('Waybill number'), { target: { value: parcel.waybillNumber } });
    fireEvent.click(button('Find parcel'));
    await screen.findByText('Parcel accepted');
  };
  const { rerender } = render(view(true));
  fireEvent.click(button('Find by waybill'));
  await find();
  expect(screen.getByText('Price recorded')).toBeTruthy();
  expect(screen.getByText('Price changed')).toBeTruthy();
  expect(screen.queryByText('Private price details')).toBeNull();
  rerender(view(false));
  expect(screen.queryByText('Price changed')).toBeNull();
  await find();
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
  expect(document.body.textContent).not.toMatch(/Supervisor|Manager|Price changed|Price recorded/);
});

it.each([
  { id: 'other' }, { businessProfileId: 'other' }, { transitTripId: 'other' }, { waybillNumber: 'other' },
  { status: 'IN_TRANSIT' }, { priceGhs: '25.01' }, { priceGhs: null }, { priceGhs: ['25'] },
  { updatedAt: before.updatedAt }, { updatedAt: '2026-10-01T10:00:00.000Z' }, { updatedAt: undefined },
])('rejects an unconfirmed parcel price on both write and recheck %j', async change => {
  const answer = { success: true, parcel: { ...priced, ...change } };
  cargoApi.setPrice.mockResolvedValue(answer);
  cargoApi.openParcel.mockResolvedValue(answer);
  for (const checkOnly of [false, true]) {
    const result = await saveParcelPrice(before, 'station', '25', checkOnly, new AbortController().signal);
    expect(result.problem).toBeTruthy();
    expect(result.saved).toBeUndefined();
  }
});

it('offers pricing only on a reviewed open parcel with a confirmed grant at this station', () => {
  const { rerender } = render(page());
  expect(button('Set the price of Books')).toBeTruthy();
  for (const input of [
    { businessId: 'other' }, { isAdminView: true }, { parcel: priced },
    { parcel: { ...before, updatedAt: null } }, { parcel: { ...before, status: 'RETURNED', priceGhs: '0' } },
    { parcel: { ...before, status: 'DELIVERED', priceGhs: undefined } }, { parcel: { ...before, status: 'NEW' } },
  ]) {
    rerender(page(input));
    expect(screen.queryByRole('button')).toBeNull();
  }
  usePermission.mockReturnValue({ status: 'unavailable', hasPermission: () => true });
  rerender(page());
  expect(screen.queryByRole('button')).toBeNull();
});

it.each(['DELIVERED', 'RETURNED'])('can record one missing legacy price on a %s parcel', async status => {
  const { rerender } = render(page({ parcel: { ...before, status } }));
  cargoApi.setPrice.mockResolvedValueOnce({ success: true, parcel: { ...priced, status } });
  write();
  await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
  for (const priceGhs of ['0.00', 0, '25.00', '', undefined]) {
    rerender(page({ parcel: { ...priced, status, priceGhs } }));
    expect(screen.queryByRole('button', { name: 'Set the price of Books' })).toBeNull();
  }
});

it('rechecks an uncertain price before another write, even after closing the dialog', async () => {
  cargoApi.setPrice.mockRejectedValueOnce(new Error('Connection dropped'));
  render(page());
  write();
  await screen.findByRole('button', { name: 'Check parcel' });
  expect(toast.go).not.toHaveBeenCalled();
  fireEvent.click(button('Cancel'));
  fireEvent.click(await screen.findByRole('button', { name: 'Set the price of Books' }));
  await act(async () => { fireEvent.click(button('Check parcel')); });
  expect(cargoApi.openParcel).toHaveBeenCalledWith('p1', 'station', expect.any(AbortSignal));
  expect(cargoApi.setPrice).toHaveBeenCalledTimes(1);
  expect(saved).toHaveBeenCalledTimes(1);
  expect(toast.go).toHaveBeenCalledWith('The station record confirms this price.');
});

it('clears the amount and locks the form when the station refuses access', async () => {
  cargoApi.setPrice.mockRejectedValueOnce({ statusCode: 403 });
  render(page());
  write();
  await screen.findByText(/Access changed/);
  expect(screen.queryByLabelText('Price (GHS)')).toBeNull();
  expect(screen.queryByRole('button', { name: /Save price|Check parcel/ })).toBeNull();
  expect(cargoApi.openParcel).not.toHaveBeenCalled();
  expect(saved).not.toHaveBeenCalled();
});

it('only allows an explicit retry after a read of the unchanged unpriced record, including free travel', async () => {
  cargoApi.setPrice.mockResolvedValueOnce({ success: false, parcel: priced })
    .mockResolvedValueOnce({ success: true, parcel: { ...priced, priceGhs: '0.00' } });
  cargoApi.openParcel.mockResolvedValueOnce({ success: true, parcel: before });
  render(page());
  write('0');
  fireEvent.click(await screen.findByRole('button', { name: 'Check parcel' }));
  await screen.findByText(/still has no price/);
  expect(cargoApi.setPrice).toHaveBeenCalledTimes(1);
  expect(saved).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(button('Save price')); });
  expect(saved).toHaveBeenCalledTimes(1);
});

it.each(['grant', 'station', 'user', 'revision'])('drops late replies on a change of %s', async kind => {
  let resolve;
  cargoApi.setPrice.mockReturnValue(new Promise(done => { resolve = done; }));
  const { rerender } = render(page());
  write();
  fireEvent.submit(screen.getByLabelText('Price (GHS)').closest('form'));
  expect(cargoApi.setPrice).toHaveBeenCalledTimes(1);
  if (kind === 'grant') usePermission.mockReturnValue({ status: 'resolved', hasPermission: () => false });
  rerender(page({
    user: { userId: 'new' }, station: { businessId: 'other' },
    revision: { parcel: { ...before, updatedAt: priced.updatedAt } },
  }[kind]));
  await act(async () => { resolve({ success: true, parcel: priced }); });
  expect(screen.queryByLabelText('Price (GHS)')).toBeNull();
  expect(saved).not.toHaveBeenCalled();
  expect(toast.go).not.toHaveBeenCalled();
});

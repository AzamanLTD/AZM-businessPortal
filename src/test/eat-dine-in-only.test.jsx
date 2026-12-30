import { fireEvent, screen, waitFor } from '@testing-library/react';
import { rightsKey } from '@/hooks/usePermission';
import { AuthContext, useAuth } from '@/lib/AuthContext';
import { shopOrders } from '@/lib/api';
import Orders from '@/pages/Orders';
import { mountPage, stubBrowser } from './commerce/harness';

const confirmed = (pickup, delivery) => ({ success: true, options: { pickup, delivery } });
const action = 'Switch to dine-in only';
const status = /^Dine-in only\. Turn on pickup or delivery/;
const service = (name) => screen.getByRole('switch', { name });

function openOrders({ category = 'FOOD_BEVERAGE', selfServiceDineIn = true, rights = 'orders.view,storefront.manage', options = confirmed(true, true) } = {}) {
  vi.spyOn(shopOrders, 'settings').mockResolvedValue(options);
  function Workplace() {
    const auth = useAuth();
    const bizProfile = { ...auth.bizProfile, selfServiceDineIn };
    return <AuthContext.Provider value={{ ...auth, bizProfile }}><Orders /></AuthContext.Provider>;
  }
  return mountPage(Workplace, { route: '/orders', type: category, as: 'staff', rights });
}

describe('Eat order service settings', () => {
  beforeAll(stubBrowser);
  afterEach(() => vi.restoreAllMocks());

  it('saves both switches at this workplace in one request and waits for confirmation', async () => {
    const { auth } = openOrders();
    const button = await screen.findByRole('button', { name: action });
    const send = globalThis.fetch;
    let finish;
    const requests = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation((url, options) => {
      if (options?.method !== 'PATCH' || !String(url).endsWith('/api/business-os/shop/fulfilment-settings')) return send(url, options);
      requests.push(options);
      return new Promise((resolve) => { finish = resolve; });
    });
    fireEvent.click(button);
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0].headers.get('x-azaman-business')).toBe(auth.bizProfile.id);
    expect(JSON.parse(requests[0].body)).toEqual({ pickup: false, delivery: false });
    expect(screen.queryByText(status)).toBeNull();
    expect(service('Pickup')).toBeChecked();
    expect(service('Delivery')).toBeDisabled();
    finish(new Response(JSON.stringify(confirmed(false, false)), { status: 200 }));
    await screen.findByText(status);
    expect(service('Pickup')).not.toBeChecked();
    expect(service('Delivery')).not.toBeChecked();
    expect(screen.queryByText('Delivery services')).toBeNull();
  });

  it.each(['Pickup', 'Delivery'])('restores just %s from confirmed dine-in only', async (method) => {
    const save = vi.spyOn(shopOrders, 'saveSettings').mockResolvedValue(confirmed(method === 'Pickup', method === 'Delivery'));
    const { auth } = openOrders({ options: confirmed(false, false), rights: 'orders.view,retail.manage' });
    await screen.findByText(status);
    fireEvent.click(service(method));
    await screen.findByRole('button', { name: action });
    expect(save).toHaveBeenCalledWith({ [method.toLowerCase()]: true }, auth.bizProfile.id);
    expect(service(method)).toBeChecked();
    expect(service(method === 'Pickup' ? 'Delivery' : 'Pickup')).not.toBeChecked();
    expect(screen.queryByText(status)).toBeNull();
  });

  it('does not report dine-in only when the server kept a service or refused the change', async () => {
    const save = vi.spyOn(shopOrders, 'saveSettings')
      .mockResolvedValueOnce(confirmed(false, true))
      .mockRejectedValueOnce(Object.assign(new Error('Unavailable'), { code: 'FULFILMENT_NEEDS_ONE' }));
    const { auth } = openOrders({ options: confirmed(true, false) });
    await screen.findByRole('button', { name: action });
    fireEvent.click(service('Pickup'));
    await screen.findByText(/store did not confirm these settings/);
    expect(save).toHaveBeenCalledWith({ pickup: false, delivery: false }, auth.bizProfile.id);
    expect(service('Pickup')).toBeChecked();
    expect(screen.queryByText(status)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: action }));
    await screen.findByText('Keep pickup or delivery on.');
    expect(service('Pickup')).toBeChecked();
    expect(screen.queryByText(status)).toBeNull();
  });

  it.each([['RETAIL', true], ['FOOD_BEVERAGE', false]])('never offers dine-in only for %s with table service %s', async (category, selfServiceDineIn) => {
    const save = vi.spyOn(shopOrders, 'saveSettings').mockResolvedValue(confirmed(false, false));
    openOrders({ category, selfServiceDineIn });
    fireEvent.click(await screen.findByRole('switch', { name: 'Delivery' }));
    await screen.findByText(/store did not confirm these settings/);
    expect(service('Delivery')).toBeChecked();
    expect(screen.queryByText(action)).toBeNull();
    expect(screen.queryByText(status)).toBeNull();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('does not grant settings access to staff who can only manage orders', async () => {
    openOrders({ rights: 'orders.manage' });
    await screen.findByTestId('shop-orders-panel');
    expect(screen.queryByText(action)).toBeNull();
    expect(screen.queryByRole('switch', { name: 'Pickup' })).toBeNull();
    expect(shopOrders.settings).not.toHaveBeenCalled();
  });

  it('can recover pickup after table QR ordering was turned off without claiming dine-in is available', async () => {
    const save = vi.spyOn(shopOrders, 'saveSettings').mockResolvedValue(confirmed(true, false));
    const { auth } = openOrders({ selfServiceDineIn: false, options: confirmed(false, false) });
    await screen.findByText(/^Pickup and delivery are off/);
    expect(screen.queryByText(status)).toBeNull();
    fireEvent.click(service('Pickup'));
    await waitFor(() => expect(service('Pickup')).toBeChecked());
    expect(save).toHaveBeenCalledWith({ pickup: true }, auth.bizProfile.id);
    expect(screen.queryByText(action)).toBeNull();
  });

  it('removes service controls when permissions change on an open board', async () => {
    const { client, auth } = openOrders();
    await screen.findByRole('button', { name: action });
    client.setQueryData(rightsKey(auth.bizProfile.id, auth.user.id), ['orders.view']);
    await waitFor(() => expect(screen.queryByText(action)).toBeNull());
    expect(screen.queryByRole('switch', { name: 'Pickup' })).toBeNull();
    expect(screen.getByTestId('shop-orders-panel')).toBeInTheDocument();
  });
});

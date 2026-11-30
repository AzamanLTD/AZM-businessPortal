// The till (POS) against the stand-in server (e2e/standin/counter.js), which
// answers as the real routes do (checked against the server on 30 Nov).
//
// What the till used to do with the real server: show every item at
// "GHS 0.00" (it read `product.price`, a field the server never sends; prices
// are `priceUsdc` and, for cash, `priceGhs`), send `qty` where the server
// reads `quantity`, and ask for the tax presets of people the server refuses
// them to.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LazyMotion, domAnimation } from 'motion/react';

import { AuthContext } from '@/lib/AuthContext';
import { invalidatePermissionCache } from '@/lib/permissionCache';
import { homeStandIn } from '../../e2e/standin/home';
import { counterStandIn } from '../../e2e/standin/counter';
import { serve } from '../../e2e/standin/serve';

const toast = vi.hoisted(() => ({ go: vi.fn(), stop: vi.fn(), neutral: vi.fn() }));
vi.mock('@/lib/toast', () => ({ toast }));

const { default: POS } = await import('@/pages/POS');

let sent = [];
function mount(search = '') {
  invalidatePermissionCache();
  const q = new URLSearchParams(search);
  const home = homeStandIn(q);
  const counter = counterStandIn(q, home.who);
  serve([...counter.routes, ...home.routes], { failing: home.failing });
  const served = window.fetch;
  sent = [];
  window.fetch = (input, init = {}) => {
    sent.push({ method: (init.method || 'GET').toUpperCase(), path: (typeof input === 'string' ? input : input.url).replace(/^https?:\/\/[^/]+/, ''), body: init.body ? JSON.parse(init.body) : null });
    return served(input, init);
  };
  const auth = {
    user: home.user, bizProfile: home.bizProfile, isAdmin: home.isAdmin, isAdminView: home.isAdmin, isOwner: home.isOwner,
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={auth}>
        <LazyMotion features={domAnimation}>
          <MemoryRouter><POS /></MemoryRouter>
        </LazyMotion>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}
const item = (name) => screen.getAllByTestId('pos-item').find((b) => b.textContent.includes(name));

beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { cleanup(); });

describe('the till', () => {
  it('shows each item at its cedi price, and an item without one as having none, never GHS 0.00', async () => {
    mount();
    await waitFor(() => expect(item('Jollof rice with grilled chicken')).toBeTruthy());
    expect(item('Jollof rice with grilled chicken').textContent).toContain('GH₵ 95.00');
    expect(item('Red red with plantain').textContent).toContain('No cedi price');
    expect(item('Red red with plantain').disabled).toBe(true);
    expect(document.body.textContent).not.toMatch(/GHS 0\.00|GH₵ 0\.00/);
  });

  it('sends quantity, as the server reads it, and says what the server answered when it refuses the sale', async () => {
    mount();
    await waitFor(() => expect(item('Kelewele')).toBeTruthy());
    fireEvent.click(item('Kelewele'));
    fireEvent.click(item('Kelewele'));
    fireEvent.click(screen.getByRole('button', { name: /Charge/ }));
    // Cash is the only way the server takes a sale; AZM and split are not offered.
    expect(screen.queryByRole('button', { name: /AZM Balance|Split/ })).toBeNull();
    const cash = await screen.findByRole('spinbutton');
    fireEvent.change(cash, { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: /Confirm Payment/ }));
    await waitFor(() => expect(toast.stop).toHaveBeenCalled());
    const order = sent.find((r) => r.method === 'POST' && r.path === '/api/business-os/pos/order');
    expect(order.body.items).toEqual([{ productId: 'p4', quantity: 2 }]);
    expect(toast.stop.mock.calls[0][0]).toMatch(/POS settlement is not available/);
  });

  it('does not ask for the tax presets of someone the server refuses them to', async () => {
    mount('as=staff&rights=orders.manage,restaurant.menu.view');
    await waitFor(() => expect(item('Kelewele')).toBeTruthy());
    expect(sent.some((r) => r.path.startsWith('/api/business-os/tax-presets'))).toBe(false);
  });

  it('says the menu is not open to someone without a menu right, not "No items found"', async () => {
    mount('as=staff&rights=orders.manage');
    expect(await screen.findByTestId('pos-products-failed')).toHaveTextContent(/The menu is not open to you/);
    expect(screen.queryByText('No items found')).toBeNull();
  });
});

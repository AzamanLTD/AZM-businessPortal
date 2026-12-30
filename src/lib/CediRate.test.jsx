import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { useCediRate } from './CediRate';
import { BusinessRates } from './BusinessRates';

const { session, read } = vi.hoisted(() => ({ session: {}, read: vi.fn() }));
vi.mock('./AuthContext', () => ({ useAuth: () => session }));
vi.mock('./apiCore', () => ({ request: read }));

let client;
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retryDelay: 1 } } });
  Object.assign(session, {
    authed: true, loading: false, switching: false, isAdmin: false,
    bizProfile: { id: 'shop' }, selectedBusinessId: null,
  });
  read.mockReset().mockResolvedValue({ liveRetailRate: 12.5, lastSync: new Date().toISOString() });
});
afterEach(() => {
  cleanup();
  client.clear();
});

function Price() {
  const { rate, loading } = useCediRate();
  return <output>{loading ? 'Loading' : rate ?? '—'}</output>;
}

function page() {
  return <QueryClientProvider client={client}>
    <BusinessRates><Price /></BusinessRates>
  </QueryClientProvider>;
}

it.each([
  ['login', { authed: false }],
  ['session recovery', { loading: true }],
  ['initial onboarding', { bizProfile: null }],
  ['marketplace overview', { isAdmin: true }],
  ['business switch', { switching: true }],
])('does not query or expose cached conversions during %s', (_, state) => {
  Object.assign(session, state);
  client.setQueryData(['fx-rate', 'USDC', 'GHS'], { ghsPerUsdc: 12, lastSync: new Date() },
    { updatedAt: Date.now() - 120_000 });
  render(page());
  expect(screen.getByText('—')).toBeVisible();
  expect(read).not.toHaveBeenCalled();
});

it('loads once when a business opens and hides the conversion on sign-out without replacing the page', async () => {
  Object.assign(session, { isAdmin: true });
  const view = render(page());
  const output = screen.getByRole('status');
  expect(read).not.toHaveBeenCalled();
  session.selectedBusinessId = 'shop';
  view.rerender(page());
  await screen.findByText('12.5');
  expect(read).toHaveBeenCalledExactlyOnceWith('/api/oracle/rates');
  session.authed = false;
  view.rerender(page());
  expect(screen.getByText('—')).toBe(output);
});

it.each([401, 403, 429])('does not retry a refused %i read', async statusCode => {
  read.mockRejectedValue(Object.assign(new Error('Refused'), { statusCode }));
  render(page());
  await waitFor(() => expect(screen.getByText('—')).toBeVisible());
  expect(read).toHaveBeenCalledOnce();
});

it('retains one retry for temporary failures', async () => {
  read.mockRejectedValueOnce(Object.assign(new Error('Temporary'), { statusCode: 503 }));
  render(page());
  await screen.findByText('12.5');
  expect(read).toHaveBeenCalledTimes(2);
});

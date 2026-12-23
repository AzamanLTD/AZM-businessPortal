import '@testing-library/jest-dom';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { AuthContext } from '@/lib/AuthContext';
import ExperienceStudio from '@/pages/ExperienceStudio';

const blueprint = {
  preset: 'DINING_JOURNEY',
  navigation: { mode: 'CONTEXTUAL', showProgress: true },
  detail: {
    presentation: 'DISH_DOSSIER',
    showGallery: true,
    showSpecifications: true,
    showOptions: true,
    showQuantity: true,
  },
  customerContext: { enabled: true, tableNumber: true, serviceMode: true, passenger: false },
  commit: { style: 'PAPER_RIP', persistentTray: true },
  motion: { tempo: 'BALANCED', reducedMotionSafe: true },
};

const response = {
  category: 'FOOD_BEVERAGE',
  blueprint,
  draftUpdatedAt: '2026-12-22T09:00:00.000Z',
  navigationModes: ['CONTEXTUAL', 'FLOOR_TRAVERSE', 'AISLE_TRAVERSE', 'JOURNEY_TIMELINE'],
  detailPresentations: ['MORPH', 'DISH_DOSSIER', 'PRODUCT_DOSSIER', 'ROOM_DOSSIER', 'SEAT_DOSSIER', 'SERVICE_DOSSIER'],
  motionTempos: ['RELAXED', 'BALANCED', 'QUICK'],
  commitStyles: ['MATERIAL', 'PAPER_RIP', 'LIFT_INTO_TRAY'],
};


afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function setup(category) {
  const calls = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  vi.stubGlobal('fetch', async (url, options) => {
    const id = options.headers.get('x-azaman-business');
    const path = new URL(url).pathname;
    const method = options.method || 'GET';
    calls.push({ id, path, method });
    let data = {};
    if (path.endsWith('/products')) {
      data = { products: [{ id: 'dish', name: 'First shop rice' }] };
    } else if (path.endsWith('/experience')) {
      if (method === 'PUT') {
        await gate;
        const { expectedUpdatedAt, ...blueprint } = JSON.parse(options.body);
        expect(expectedUpdatedAt).toBe(response.draftUpdatedAt);
        return new Response(JSON.stringify({ success: true, data: blueprint, draftUpdatedAt: '2026-12-22T09:01:00.000Z' }));
      }
      data = { ...response, category: typeof category === 'function' ? category(id) : category };
    }
    return new Response(JSON.stringify({ success: true, data }));
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const tree = id => (
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={{ user: { id: 1 }, bizProfile: id ? { id } : null }}>
        <ExperienceStudio />
      </AuthContext.Provider>
    </QueryClientProvider>
  );
  const view = render(tree(null));
  expect(calls).toEqual([]);
  view.rerender(tree('first'));
  return { calls, release, switchJob: () => view.rerender(tree('second')) };
}

it.each([
  ['FOOD_BEVERAGE', '/api/business/products'],
  ['RETAIL', '/api/business/products'],
  ['HOTEL', '/api/business-os/hotel/rooms'],
  ['TRANSIT', '/api/marketplace/business/trips'],
])('binds the settings and preview to each %s workplace', async (category, path) => {
  const lab = setup(category);
  await waitFor(() => expect(lab.calls).toContainEqual({ id: 'first', method: 'GET', path }));
  lab.switchJob();
  await waitFor(() => expect(lab.calls).toContainEqual({ id: 'second', method: 'GET', path }));
  expect(lab.calls.filter(c => c.path.endsWith('/experience')).map(c => c.id)).toEqual(['first', 'second']);
});

it('a delayed answer cannot move a save or its success notice to the next workplace', async () => {
  const lab = setup('FOOD_BEVERAGE');
  fireEvent.click(await screen.findByRole('button', { name: /Material commit/i }));
  fireEvent.click(screen.getByRole('button', { name: /Save experience/i }));
  await waitFor(() => expect(lab.calls).toContainEqual({ id: 'first', path: '/api/storefront/me/experience', method: 'PUT' }));
  lab.switchJob();
  await screen.findByText('Commit behavior');
  await act(async () => lab.release());
  await waitFor(() => expect(lab.calls.filter(c => c.method === 'PUT')).toEqual([
    { id: 'first', path: '/api/storefront/me/experience', method: 'PUT' },
  ]));
  expect(screen.queryByText(/Saved as a storefront draft/)).toBeNull();
});

it('clears the old menu when entering Fuel without a content preview', async () => {
  const lab = setup(id => id === 'first' ? 'FOOD_BEVERAGE' : 'FUEL');
  await screen.findByText('First shop rice');
  lab.switchJob();
  await screen.findByText('Nothing to preview yet');
  expect(screen.queryByText('First shop rice')).toBeNull();
  expect(lab.calls.filter(c => c.id === 'second').map(c => c.path)).toEqual(['/api/storefront/me/experience']);
});

it('keeps edits made after Save was pressed and identifies what remains unsaved', async () => {
  const lab = setup('FOOD_BEVERAGE');
  fireEvent.click(await screen.findByRole('button', { name: /Save experience/i }));
  await waitFor(() => expect(lab.calls.some(c => c.method === 'PUT')).toBe(true));
  const tray = screen.getByLabelText('Keep a persistent customer tray / bag');
  fireEvent.click(tray);
  await act(async () => lab.release());
  await screen.findByText(/Save again to include/);
  expect(tray).not.toBeChecked();
});

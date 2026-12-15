// The Floor card on the Eat home page: hidden while the 3D switch is off, the same two requests as the Floor plan
// page, an unknown table is a grey dash and never counted as free, a failure is not drawn as an empty floor, and
// 3D shows only for someone who chose it on a device that can run it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { AuthContext } from '@/lib/AuthContext';
import { invalidatePermissionCache } from '@/lib/permissionCache';

let webgl = false;
vi.mock('@/stage/useWebGL2', () => ({ detectWebGL2: () => webgl, useWebGL2: () => webgl }));
vi.mock('@/components/floor3d/FloorTwin', () => ({ default: () => <div data-testid="floor-3d-stub" /> }));
import FloorPreview from '@/components/today/FloorPreview';

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const meta = (x, y) => ({ positionX: x, positionY: y, shape: 'rectangle', size: 'medium', seats: 4 });
const TABLES = [
  { id: 't1', label: 'Table 1', locationId: 'l1', isActive: true, metadata: meta(40, 30), currentTab: null },
  { id: 't2', label: 'Table 2', locationId: 'l1', isActive: true, metadata: meta(220, 30), currentTab: { id: 'a', status: 'EATING', customerName: 'Ama' } },
  { id: 't3', label: 'Table 3', locationId: 'l1', isActive: true, metadata: meta(400, 30), currentTab: { id: 'b', status: 'SOMETHING_NEW' } },
];
let asked;

function serve({ failTables = false, rights = null } = {}) {
  vi.stubGlobal('fetch', vi.fn(async (input) => {
    const path = String(typeof input === 'string' ? input : input.url).replace(/^https?:\/\/[^/]+/, '');
    asked.push(path);
    if (/\/business-os\/employees\/me/.test(path)) {
      return json(200, rights === null ? { success: true, employee: { id: 'e0', role: 'OWNER', effectivePermissions: ['*'] } } : { success: true, employee: { id: 'e1', role: 'STAFF', effectivePermissions: rights } });
    }
    if (/\/api\/business\/locations$/.test(path)) return json(200, { success: true, locations: [{ id: 'l1', label: 'Osu', isActive: true }] });
    if (/\/restaurant\/tables/.test(path)) return failTables ? json(500, { success: false, message: 'boom' }) : json(200, { success: true, tables: TABLES });
    return json(404, { success: false });
  }));
}

function mount({ enabled = true, admin = false, owner = true } = {}) {
  const auth = {
    user: { id: 20, role: admin ? 'ADMIN' : 'USER' }, bizProfile: { id: 'b1', business_type: 'RESTAURANT' },
    isAdmin: admin, isAdminView: admin, isOwner: owner, authed: true, loading: false,
  };
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AuthContext.Provider value={auth}><MemoryRouter><FloorPreview enabled={enabled} /></MemoryRouter></AuthContext.Provider>
    </QueryClientProvider>,
  );
}
const tablesAsked = () => asked.some((p) => p.includes('/restaurant/tables'));

beforeEach(() => {
  asked = [];
  webgl = false;
  window.localStorage.clear();
  invalidatePermissionCache();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('the Floor card', () => {
  it('is hidden, and asks the server nothing, while the 3D switch is off', async () => {
    serve();
    const { container } = mount({ enabled: false });
    await new Promise((r) => setTimeout(r, 30));
    expect(container).toBeEmptyDOMElement();
    expect(asked).toEqual([]);
  });

  it('draws the flat floor from the same requests as the Floor plan page', async () => {
    serve();
    mount();
    await waitFor(() => expect(screen.getByTestId('floor-canvas')).toBeInTheDocument());
    expect(asked.some((p) => /\/api\/business\/locations$/.test(p))).toBe(true);
    expect(tablesAsked()).toBe(true);
    expect(screen.queryByTestId('floor-3d-stub')).toBeNull();
    expect(screen.getByTestId('floor-preview-counts')).toHaveTextContent('3 tables');
  });

  it('never counts a table it cannot read as free, and says so with a dash', async () => {
    serve();
    mount();
    await waitFor(() => expect(screen.getByTestId('floor-preview-counts')).toBeInTheDocument());
    const counts = screen.getByTestId('floor-preview-counts');
    expect(within(counts).getByText('1 free')).toBeInTheDocument();
    expect(within(counts).getByText('1 not known —')).toBeInTheDocument();
    expect(within(screen.getByTestId('table-t3')).getByText('—')).toBeInTheDocument();
  });

  it('says the floor could not be loaded, and shows no counts, when the tables fail', async () => {
    serve({ failTables: true });
    mount();
    await waitFor(() => expect(screen.getByTestId('floor-preview')).toHaveTextContent(/could not be loaded/i));
    expect(screen.queryByTestId('floor-preview-counts')).toBeNull();
    expect(screen.queryByTestId('floor-canvas')).toBeNull();
  });

  it('is hidden in admin view and for staff without the tables right', async () => {
    serve();
    const a = mount({ admin: true, owner: false });
    await new Promise((r) => setTimeout(r, 30));
    expect(a.container).toBeEmptyDOMElement();
    expect(tablesAsked()).toBe(false);
    cleanup();
    serve({ rights: ['orders.view'] });
    const s = mount({ owner: false });
    await new Promise((r) => setTimeout(r, 30));
    expect(s.container).toBeEmptyDOMElement();
    expect(tablesAsked()).toBe(false);
  });

  it('shows 3D only to someone who chose it, on a device that can run it', async () => {
    serve();
    webgl = true;
    Object.defineProperty(navigator, 'hardwareConcurrency', { value: 8, configurable: true });
    window.localStorage.setItem('azaman.floor-view.20', '3d');
    mount();
    await waitFor(() => expect(screen.getByTestId('floor-3d-stub')).toBeInTheDocument());
    cleanup();
    // The same choice on a weak device is the flat plan.
    Object.defineProperty(navigator, 'hardwareConcurrency', { value: 2, configurable: true });
    mount();
    await waitFor(() => expect(screen.getByTestId('floor-canvas')).toBeInTheDocument());
    expect(screen.queryByTestId('floor-3d-stub')).toBeNull();
    Object.defineProperty(navigator, 'hardwareConcurrency', { value: 8, configurable: true });
  });

  it('stays flat for someone who has not chosen 3D', async () => {
    serve();
    webgl = true;
    mount();
    await waitFor(() => expect(screen.getByTestId('floor-canvas')).toBeInTheDocument());
    expect(screen.queryByTestId('floor-3d-stub')).toBeNull();
  });
});

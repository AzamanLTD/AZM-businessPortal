// Team access against the server's rules for whom a person may act on
// (services/businessOS/employeeService.js assertMayManage): no role change on
// your own record, and no role, rights or removal for anyone holding a right
// you do not hold. And while your own rights are loading, the page does not
// say you cannot add anyone.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

const { requestMock } = vi.hoisted(() => ({ requestMock: vi.fn() }));

vi.mock('@/lib/api', () => ({
  request: (...a) => requestMock(...a),
  businessOSEmployees: {
    me: () => requestMock('/api/business-os/employees/me'),
    list: () => requestMock('/api/business-os/employees'),
    create: (d) => requestMock('/api/business-os/employees', { method: 'POST', body: d }),
    remove: (id) => requestMock(`/api/business-os/employees/${id}`, { method: 'DELETE' }),
    setPermissions: (id, permissions) => requestMock(`/api/business-os/employees/${id}/permissions`, { method: 'POST', body: { permissions } }),
    updateRole: (id, role) => requestMock(`/api/business-os/employees/${id}/role`, { method: 'PATCH', body: { role } }),
  },
  businessOS: { getPermissionTemplates: () => requestMock('/api/business-os/permission-templates') },
}));
vi.mock('@/lib/toast', () => ({ toast: { go: vi.fn(), stop: vi.fn() } }));

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthContext } from '@/lib/AuthContext';
import { invalidatePermissionCache } from '@/lib/permissionCache';
import TeamAccess from '@/pages/settings/TeamAccess';
import { mayManage } from '@/lib/teamAuthority';

const MINE = ['employees.view', 'employees.create', 'employees.permissions', 'employees.terminate', 'orders.view'];
const TEMPLATES = {
  employeeTemplates: { STAFF: [], WAITER: ['orders.view'], CHEF: ['restaurant.kitchen.view'] },
  permissionKeys: { orders: [{ key: 'orders.view', label: 'View orders' }], finance: [{ key: 'finance.view', label: 'View finance' }] },
};
const row = (id, userId, username, role, permissions) => ({ id, userId, status: 'ACTIVE', role, permissions, user: { id: userId, username, email: `${username}@biz.example` } });
const EMPLOYEES = { employees: [
  row('emp-me', 'user-1', 'me.manager', 'MANAGER', MINE),
  row('emp-low', 2, 'ama.waiter', 'WAITER', ['orders.view']),
  row('emp-high', 3, 'kofi.finance', 'SUPERVISOR', ['orders.view', 'finance.view']),
  row('emp-old', 4, 'yaw.legacy', 'STAFF', ['view_finance']),
] };

const answers = ({ me = async () => ({ employee: { role: 'MANAGER', effectivePermissions: MINE } }) } = {}) => async (url) => {
  if (String(url).includes('/employees/me')) return me();
  if (String(url).includes('/permission-templates')) return TEMPLATES;
  return EMPLOYEES;
};

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
const page = (qc, bizProfile) => (
  <QueryClientProvider client={qc}>
    <AuthContext.Provider value={{ user: { id: 'user-1' }, bizProfile, isAdmin: false }}>
      <TeamAccess />
    </AuthContext.Provider>
  </QueryClientProvider>
);

beforeEach(() => { requestMock.mockReset(); invalidatePermissionCache(); });

describe('whom a manager may act on', () => {
  it('offers no role change on their own record, and nothing for someone holding a right they lack', async () => {
    requestMock.mockImplementation(answers());
    render(page(client(), null));
    await waitFor(() => expect(screen.getByText('ama.waiter')).toBeTruthy());
    await waitFor(() => expect(screen.getByLabelText('Role of ama.waiter')).toBeTruthy());

    // Their own record: no role, no removal; their own rights they may narrow.
    expect(screen.queryByLabelText('Role of me.manager')).toBeNull();
    expect(screen.queryByLabelText('Remove me.manager')).toBeNull();
    expect(screen.getByLabelText('Edit permissions for me.manager')).toBeTruthy();

    // Someone whose every right they hold: all of it.
    expect(screen.getByLabelText('Edit permissions for ama.waiter')).toBeTruthy();
    expect(screen.getByLabelText('Remove ama.waiter')).toBeTruthy();

    // Someone holding finance.view, which they lack (also under its old name): nothing.
    for (const name of ['kofi.finance', 'yaw.legacy']) {
      expect(screen.queryByLabelText(`Role of ${name}`)).toBeNull();
      expect(screen.queryByLabelText(`Edit permissions for ${name}`)).toBeNull();
      expect(screen.queryByLabelText(`Remove ${name}`)).toBeNull();
    }
  });

  it('the owner may act on everyone', async () => {
    requestMock.mockImplementation(answers());
    render(page(client(), { id: 'biz-1', userId: 'user-1' }));
    await waitFor(() => expect(screen.getByLabelText('Role of kofi.finance')).toBeTruthy());
    expect(screen.getByLabelText('Edit permissions for yaw.legacy')).toBeTruthy();
  });

  it('follows the server\'s ceiling', () => {
    const actor = { userId: 9, rights: ['orders.view', 'finance.view'] };
    expect(mayManage({ userId: 9, permissions: [] }, actor)).toBe(false);
    expect(mayManage({ userId: 1, permissions: ['view_finance', 'orders.view'] }, actor)).toBe(true);
    expect(mayManage({ userId: 1, permissions: ['*'] }, actor)).toBe(false);
    expect(mayManage({ userId: 1, permissions: ['payroll.process'] }, actor)).toBe(false);
    expect(mayManage({ userId: 1, permissions: ['team_access.manage'] }, actor)).toBe(true);
    expect(mayManage({ userId: 9, permissions: [] }, { userId: 9, rights: ['*'] })).toBe(true);
    // Rights unknown: the server decides on the ceiling; the own record is still refused.
    expect(mayManage({ userId: 1, permissions: ['payroll.process'] }, { userId: 9, unknown: true })).toBe(true);
    expect(mayManage({ userId: 9, permissions: [] }, { userId: 9, unknown: true })).toBe(false);
  });
});

describe('adding someone while the editor\'s own rights load', () => {
  it('shows loading, never "you cannot add anyone"', async () => {
    let second;
    let calls = 0;
    requestMock.mockImplementation(answers({
      me: () => {
        calls += 1;
        if (calls === 1) return Promise.resolve({ employee: { role: 'MANAGER', effectivePermissions: MINE } });
        return new Promise((resolve) => { second = resolve; });
      },
    }));
    const qc = client();
    const view = render(page(qc, null));
    fireEvent.click(await screen.findByRole('button', { name: /Add member/ }));
    await waitFor(() => expect(screen.getByLabelText('Role')).toBeTruthy());

    // The employer's profile arrives: the rights are asked again, for that business.
    view.rerender(page(qc, { id: 'biz-1', userId: 'owner-9' }));
    await waitFor(() => expect(calls).toBe(2));
    expect(screen.getByTestId('team-rights-loading')).toBeTruthy();
    expect(screen.queryByTestId('team-no-grantable-role')).toBeNull();
    expect(screen.queryByText(/cannot add anyone/)).toBeNull();

    await act(async () => { second({ employee: { role: 'MANAGER', effectivePermissions: MINE } }); });
    await waitFor(() => expect(screen.queryByTestId('team-rights-loading')).toBeNull());
  });
});

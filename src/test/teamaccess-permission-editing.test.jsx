// src/test/teamaccess-permission-editing.test.jsx
// =============================================================================
// TeamAccess permission-editing contract (review findings 3 and 4).
//
// Finding 3 — employees.permissions now has a real editing flow against the
// existing backend contract (POST /api/business-os/employees/:id/permissions):
//   • the edit control appears only for actors holding employees.permissions
//   • saves submit the full permissions array and await the server verdict
//   • no optimistic success: the editor closes only after confirmation
//   • a server refusal keeps the editor open, retains the draft, shows the
//     server's message, and never fires a success toast
//   • duplicate submits are impossible while a save is in flight
//
// Finding 4 — the team/permission-template queries no longer depend on a
// BusinessProfile; the backend resolves the actor's business (ownership, then
// active employment), so an employee without a profile still loads the team
// surface (the server still refuses anything employees.view does not cover).
// =============================================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const { requestMock, toastGo, toastStop } = vi.hoisted(() => ({
  requestMock: vi.fn(),
  toastGo: vi.fn(),
  toastStop: vi.fn(),
}));

vi.mock('@/lib/api', () => ({
  request: (...a) => requestMock(...a),
  businessOSEmployees: {
    me: () => requestMock('/api/business-os/employees/me'),
    list: () => requestMock('/api/business-os/employees'),
    create: (d) => requestMock('/api/business-os/employees', { method: 'POST', body: d }),
    update: (id, d) => requestMock(`/api/business-os/employees/${id}`, { method: 'PATCH', body: d }),
    remove: (id) => requestMock(`/api/business-os/employees/${id}`, { method: 'DELETE' }),
    setPermissions: (id, permissions, rightsVersion) =>
      requestMock(`/api/business-os/employees/${id}/permissions`, { method: 'POST', body: { permissions, rightsVersion } }),
    updateRole: (id, role, rightsVersion) => requestMock(`/api/business-os/employees/${id}/role`, { method: 'PATCH', body: { role, rightsVersion } }),
  },
  businessOS: {
    getPermissionTemplates: () => requestMock('/api/business-os/permission-templates'),
  },
}));
vi.mock('@/lib/toast', () => ({ toast: { go: toastGo, stop: toastStop } }));

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthContext } from '@/lib/AuthContext';
import { invalidatePermissionCache } from '@/lib/permissionCache';
import TeamAccess from '@/pages/settings/TeamAccess';

const queryClient = () => new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
});

const TEMPLATES = {
  templates: { OWNER: { label: 'Owner', permissions: ['*'] }, MANAGER: { label: 'Manager', permissions: ['orders.manage'] } },
  // The roles an employee row can carry (the EmployeeRole enum minus OWNER) and their starting rights.
  employeeTemplates: { STAFF: [], CHEF: ['restaurant.kitchen.view'] },
  permissionKeys: {
    orders: [
      { key: 'orders.view', label: 'View orders', module: 'Orders' },
      { key: 'orders.manage', label: 'Manage orders', module: 'Orders' },
      { key: 'orders.refund', label: 'Issue refunds', module: 'Orders' },
    ],
    employees: [
      { key: 'employees.view', label: 'View employees', module: 'Workforce' },
    ],
    hotels: [
      { key: 'hotel.events.admit', label: 'Admit event guests', module: 'Hotels' },
    ],
  },
  allKeys: ['orders.view', 'orders.manage', 'orders.refund', 'employees.view', 'hotel.events.admit'],
};

// The rows as GET /api/business-os/employees sends them: no name or email of their own, a `user`.
const EMPLOYEES = {
  employees: [
    { id: 'emp-1', userId: 1, status: 'ACTIVE', role: 'STAFF', permissions: ['orders.view'], user: { id: 1, username: 'ama.mensah', azamanId: 'AZM-000000021' } },
    { id: 'emp-2', userId: 2, status: 'ACTIVE', role: 'MANAGER', permissions: ['orders.manage', 'orders.view'], user: { id: 2, username: 'kofi.boateng', email: 'kofi@biz.gh' } },
  ],
};

const page = (perms) => async (url) => {
    if (String(url).includes('/employees/me')) return { employee: { role: 'MANAGER', effectivePermissions: perms } };
    if (String(url).includes('/permission-templates')) return TEMPLATES;
    if (String(url).includes('/employees/emp-1/permissions')) return { success: true, employee: {} };
    return EMPLOYEES;
};

async function renderTeamAccess({ perms = ['employees.view', 'employees.permissions'], bizProfile = null, impl = null, waitName = 'ama.mensah' } = {}) {
  requestMock.mockImplementation(impl || page(perms));
  const out = render(
    <QueryClientProvider client={queryClient()}>
      <AuthContext.Provider value={{ user: { id: 'user-1' }, bizProfile, isAdmin: false }}>
        <TeamAccess />
      </AuthContext.Provider>
    </QueryClientProvider>
  );
  await waitFor(() => expect(screen.getByText(waitName)).toBeTruthy());
  return out;
}

beforeEach(() => {
  requestMock.mockReset().mockImplementation(page([]));
  toastGo.mockReset();
  toastStop.mockReset();
  invalidatePermissionCache();
});

// ama.mensah holds orders.view. The server lets only someone holding every
// right she holds change her rights or role (employeeService.js
// assertMayManage), so the person editing holds orders.view too.
describe('TeamAccess — permission editing flow (Finding 3)', () => {
  it('keeps a stale draft from restoring a revoked door grant after a server conflict', async () => {
    const versions = ['0123456789abcdef', '0123456789abcdee'];
    let reads = 0;
    await renderTeamAccess({
      bizProfile: { id: 'inn', userId: 'user-1', category: 'HOSPITALITY' },
      impl: async url => {
        if (url.endsWith('/permission-templates')) return TEMPLATES;
        if (url.endsWith('/permissions')) throw Object.assign(new Error('Rights changed'), { code: 'RIGHTS_CHANGED', statusCode: 409 });
        const rightsVersion = versions[reads++];
        const permissions = reads === 1 ? ['hotel.events.admit'] : [];
        return { employees: [{ ...EMPLOYEES.employees[0], rightsVersion, permissions }] };
      },
    });
    const edit = () => fireEvent.click(screen.getByLabelText(/Edit permissions for ama.mensah/i));
    edit();
    expect(screen.getByLabelText('Admit event guests').checked).toBe(true);
    fireEvent.click(screen.getByText('Save permissions'));
    expect(await screen.findByText(/Cancel and reopen the editor/)).toBeTruthy();
    expect(requestMock).toHaveBeenCalledWith('/api/business-os/employees/emp-1/permissions',
      { method: 'POST', body: { permissions: ['hotel.events.admit'], rightsVersion: versions[0] } });
    await waitFor(() => expect(reads).toBe(2));
    expect(screen.getByText('Save permissions').closest('button').disabled).toBe(true);
    expect(toastGo).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Cancel'));
    edit();
    expect(screen.getByLabelText('Admit event guests').checked).toBe(false);
  });

  it('sends the rights version shown when confirming a change of role', async () => {
    const rightsVersion = '0123456789abcdef';
    await renderTeamAccess({
      bizProfile: { id: 'inn', userId: 'user-1', category: 'HOSPITALITY' },
      impl: async url => url.endsWith('/permission-templates') ? TEMPLATES
        : { employees: [{ ...EMPLOYEES.employees[0], rightsVersion }] },
    });
    fireEvent.change(screen.getByLabelText('Role of ama.mensah'), { target: { value: 'CHEF' } });
    fireEvent.click(await screen.findByRole('button', { name: /Change to chef/i }));
    await waitFor(() => expect(requestMock).toHaveBeenCalledWith('/api/business-os/employees/emp-1/role',
      { method: 'PATCH', body: { role: 'CHEF', rightsVersion } }));
  });

  it('lets the hotel owner grant entry without adding marketing or room access', async () => {
    await renderTeamAccess({ bizProfile: { id: 'inn', userId: 'user-1', category: 'HOSPITALITY' } });
    fireEvent.click(screen.getByLabelText(/Edit permissions for ama.mensah/i));
    fireEvent.click(screen.getByLabelText('Admit event guests'));
    expect(screen.getByText(/venue-wide grant/)).toBeTruthy();
    fireEvent.click(screen.getByText('Save permissions'));
    await waitFor(() => expect(requestMock).toHaveBeenCalledWith(
      '/api/business-os/employees/emp-1/permissions',
      { method: 'POST', body: { permissions: ['orders.view', 'hotel.events.admit'] } },
    ));
  });

  it('keeps hotel entry out of other business settings', async () => {
    await renderTeamAccess({ bizProfile: { id: 'shop', userId: 'user-1', category: 'RETAIL' } });
    fireEvent.click(screen.getByLabelText(/Edit permissions for ama.mensah/i));
    expect(screen.queryByLabelText('Admit event guests')).toBeNull();
  });

  it('shows the edit control for an actor holding employees.permissions', async () => {
    await renderTeamAccess({ perms: ['employees.view', 'employees.permissions', 'orders.view'] });
    expect(screen.getByLabelText(/Edit permissions for ama.mensah/i)).toBeTruthy();
  });

  it('hides the edit control without employees.permissions', async () => {
    await renderTeamAccess({ perms: ['employees.view', 'employees.update'] });
    expect(screen.queryByLabelText(/Edit permissions for/i)).toBeNull();
  });

  it('submits the full permissions array to the existing backend contract on save', async () => {
    await renderTeamAccess({ perms: ['employees.view', 'employees.permissions', 'orders.view', 'orders.manage'] });
    fireEvent.click(screen.getByLabelText(/Edit permissions for ama.mensah/i));
    // Toggle "Manage orders" on (draft starts from the employee's current set).
    fireEvent.click(screen.getByLabelText(/Manage orders/i));
    fireEvent.click(screen.getByText('Save permissions'));
    await waitFor(() => {
      expect(requestMock).toHaveBeenCalledWith(
        '/api/business-os/employees/emp-1/permissions',
        { method: 'POST', body: { permissions: ['orders.view', 'orders.manage'] } },
      );
    });
  });

  it('closes the editor only after the server confirms, with a success toast', async () => {
    await renderTeamAccess({ perms: ['employees.view', 'employees.permissions', 'orders.view'] });
    fireEvent.click(screen.getByLabelText(/Edit permissions for ama.mensah/i));
    fireEvent.click(screen.getByText('Save permissions'));
    await waitFor(() => expect(toastGo).toHaveBeenCalledWith('Permissions updated'));
    await waitFor(() => expect(screen.queryByTestId('perms-editor-emp-1')).toBeNull());
  });

  it('keeps the editor open and honest on server refusal — no optimistic success', async () => {
    await renderTeamAccess({
      perms: ['employees.view', 'employees.permissions', 'orders.view'],
      impl: async (url) => {
        if (String(url).includes('/employees/me')) return { employee: { role: 'MANAGER', effectivePermissions: ['employees.view', 'employees.permissions', 'orders.view'] } };
        if (String(url).includes('/permission-templates')) return TEMPLATES;
        if (String(url).includes('/employees/emp-1/permissions')) throw new Error('You cannot grant permissions above your own');
        return EMPLOYEES;
      },
    });
    fireEvent.click(screen.getByLabelText(/Edit permissions for ama.mensah/i));
    fireEvent.click(screen.getByText('Save permissions'));
    await waitFor(() => expect(toastStop).toHaveBeenCalled());
    // Editor stays open with the server's message; no success toast fired.
    expect(screen.getByTestId('perms-editor-emp-1')).toBeTruthy();
    expect(screen.getByTestId('perms-error-emp-1').textContent).toMatch(/cannot grant permissions above your own/i);
    expect(toastGo).not.toHaveBeenCalledWith('Permissions updated');
  });

  it('prevents duplicate submissions while a save is in flight', async () => {
    let resolveSave;
    await renderTeamAccess({
      perms: ['employees.view', 'employees.permissions', 'orders.view'],
      impl: async (url) => {
        if (String(url).includes('/employees/me')) return { employee: { role: 'MANAGER', effectivePermissions: ['employees.view', 'employees.permissions', 'orders.view'] } };
        if (String(url).includes('/permission-templates')) return TEMPLATES;
        if (String(url).includes('/employees/emp-1/permissions')) return new Promise(r => { resolveSave = r; });
        return EMPLOYEES;
      },
    });
    fireEvent.click(screen.getByLabelText(/Edit permissions for ama.mensah/i));
    fireEvent.click(screen.getByText('Save permissions'));
    await waitFor(() => expect(screen.getByText('Saving…')).toBeTruthy());
    const saveBtn = screen.getByText('Saving…').closest('button');
    expect(saveBtn.disabled).toBe(true);
    // Resolve the in-flight save; exactly one POST happened.
    resolveSave({ success: true, employee: {} });
    await waitFor(() => expect(screen.queryByText('Saving…')).toBeNull());
    const saves = requestMock.mock.calls.filter(c => String(c[0]).includes('/permissions'));
    expect(saves.length).toBe(1);
  });

  it('never shows an edit affordance for the OWNER row', async () => {
    await renderTeamAccess({
      perms: ['employees.view', 'employees.permissions'],
      impl: async (url) => {
        if (String(url).includes('/employees/me')) return { employee: { role: 'MANAGER', effectivePermissions: ['employees.view', 'employees.permissions'] } };
        if (String(url).includes('/permission-templates')) return TEMPLATES;
        return { employees: [{ id: 'emp-0', userId: 9, status: 'ACTIVE', role: 'OWNER', permissions: ['*'], user: { id: 9, username: 'owner.person', email: 'own@biz.gh' } }] };
      },
      waitName: 'owner.person',
    });
    expect(screen.queryByLabelText(/Edit permissions for owner.person/i)).toBeNull();
  });
});

describe('TeamAccess — employee without a BusinessProfile (Finding 4)', () => {
  it('loads the team surface for an employee with no profile of their own', async () => {
    await renderTeamAccess({ perms: ['employees.view', 'employees.permissions'], bizProfile: null });
    // Both queries fired — no profile-only gate blocking them.
    const urls = requestMock.mock.calls.map(c => String(c[0]));
    expect(urls.some(u => u.includes('/api/business-os/employees'))).toBe(true);
    expect(urls.some(u => u.includes('/api/business-os/permission-templates'))).toBe(true);
    expect(screen.getByText('ama.mensah')).toBeTruthy();
    expect(screen.getByText('kofi.boateng')).toBeTruthy();
  });
});

describe('TeamAccess — adding people and changing roles (the backend contract)', () => {
  it("adds a member by Azaman username or email, with an employee role and its default rights", async () => {
    await renderTeamAccess({ perms: ['employees.view', 'employees.create', 'restaurant.kitchen.view'] });
    fireEvent.click(screen.getByText('Add member'));
    fireEvent.change(screen.getByPlaceholderText(/ama.owusu or AZM-000012345/i), { target: { value: 'kwesi' } });
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'CHEF' } });
    fireEvent.click(screen.getByText('Add to the team'));
    await waitFor(() => {
      expect(requestMock).toHaveBeenCalledWith('/api/business-os/employees', {
        method: 'POST', body: { azmId: 'kwesi', role: 'CHEF', permissions: ['restaurant.kitchen.view'] },
      });
    });
  });

  it('a role change goes to the role route (the generic update refuses role)', async () => {
    await renderTeamAccess({ perms: ['employees.view', 'employees.update', 'employees.permissions', 'restaurant.kitchen.view', 'orders.view'] });
    fireEvent.change(screen.getByLabelText('Role of ama.mensah'), { target: { value: 'CHEF' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Change to Chef' }));
    await waitFor(() => {
      expect(requestMock).toHaveBeenCalledWith('/api/business-os/employees/emp-1/role', { method: 'PATCH', body: { role: 'CHEF' } });
    });
  });

  it('a role change is asked first, naming the rights the person would lose; nothing is sent until yes', async () => {
    await renderTeamAccess({ perms: ['employees.view', 'employees.permissions', 'restaurant.kitchen.view', 'orders.view'] });
    fireEvent.change(screen.getByLabelText('Role of ama.mensah'), { target: { value: 'CHEF' } });
    const confirm = await screen.findByTestId('role-change-confirm');
    expect(confirm.textContent).toMatch(/Change ama.mensah from Staff to Chef/);
    // ama.mensah holds orders.view, which the Chef role does not start with.
    expect(screen.getByTestId('role-change-lost').textContent).toContain('View orders');
    expect(requestMock.mock.calls.some((c) => String(c[0]).endsWith('/role'))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Keep Staff' }));
    await waitFor(() => expect(screen.queryByTestId('role-change-confirm')).toBeNull());
    expect(requestMock.mock.calls.some((c) => String(c[0]).endsWith('/role'))).toBe(false);
  });

  it('offers only the roles and rights the person changing them holds', async () => {
    await renderTeamAccess({ perms: ['employees.view', 'employees.permissions', 'employees.create', 'orders.view'] });
    // Chef starts with restaurant.kitchen.view, which this manager does not hold.
    const select = screen.getByLabelText('Role of ama.mensah');
    expect([...select.querySelectorAll('option')].map((o) => o.value)).toEqual(['STAFF']);
    fireEvent.click(screen.getByLabelText(/Edit permissions for ama.mensah/i));
    expect(screen.getByLabelText(/View orders/i).disabled).toBe(false);
    expect(screen.getByLabelText(/Manage orders/i).disabled).toBe(true);
    expect(screen.getByLabelText(/Issue refunds/i).disabled).toBe(true);
    fireEvent.click(screen.getByText('Add member'));
    expect([...screen.getByLabelText('Role').querySelectorAll('option')].map((o) => o.value)).toEqual(['STAFF']);
  });

  it('refuses to add anyone while the roles are not known (a failed read never adds a person with no rights)', async () => {
    await renderTeamAccess({
      perms: ['employees.view', 'employees.create'],
      impl: async (url) => {
        if (String(url).includes('/employees/me')) return { employee: { role: 'MANAGER', effectivePermissions: ['employees.view', 'employees.create'] } };
        if (String(url).includes('/permission-templates')) throw Object.assign(new Error('Internal error'), { statusCode: 500 });
        return EMPLOYEES;
      },
    });
    fireEvent.click(screen.getByText('Add member'));
    expect(await screen.findByTestId('team-roles-failed')).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText(/ama.owusu or AZM-000012345/i), { target: { value: 'kwesi' } });
    const addBtn = screen.getByText('Add to the team').closest('button');
    expect(addBtn.disabled).toBe(true);
    fireEvent.click(addBtn);
    expect(requestMock.mock.calls.some((c) => c[0] === '/api/business-os/employees' && c[1]?.method === 'POST')).toBe(false);
  });

  it('a role change needs employees.permissions (the role route asks for it), not employees.update', async () => {
    await renderTeamAccess({ perms: ['employees.view', 'employees.update'] });
    expect(screen.queryByLabelText('Role of ama.mensah')).toBeNull();
  });

  it('names each person from their user, never blank, and keeps removed people apart', async () => {
    await renderTeamAccess({
      perms: ['employees.view'],
      impl: async (url) => {
        if (String(url).includes('/employees/me')) return { employee: { role: 'MANAGER', effectivePermissions: ['employees.view'] } };
        if (String(url).includes('/permission-templates')) return TEMPLATES;
        return { employees: [...EMPLOYEES.employees, { id: 'emp-3', userId: 3, status: 'TERMINATED', role: 'WAITER', permissions: [], user: { id: 3, username: 'yaw.darko', azamanId: 'AZM-000000022' } }] };
      },
    });
    expect(screen.getByText('AZM-000000021', { exact: false })).toBeTruthy();
    expect(screen.getByText('Waiter')).toBeTruthy();
    expect(screen.getAllByText('No longer on the team').length).toBe(2);
  });
});

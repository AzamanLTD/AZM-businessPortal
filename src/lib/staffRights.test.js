import { beforeEach, expect, it, vi } from 'vitest';
import { request } from './apiCore';
import { businessOSEmployees } from './api';
import { employeeApi } from './marketplaceApi';

vi.mock('./apiCore', async original => ({ ...await original(), request: vi.fn() }));
beforeEach(() => request.mockReset());

it.each([
  ['Team access', businessOSEmployees.setPermissions, businessOSEmployees.updateRole],
  ['Employees', employeeApi.updatePermissions, employeeApi.updateRole],
])('%s sends the reviewed version with role and permission edits and keeps older snapshots compatible',
  async (_, updatePermissions, updateRole) => {
    const rightsVersion = '0123456789abcdef';
    const permissions = ['hotel.events.admit'];
    await updatePermissions('door', permissions, rightsVersion);
    await updateRole('door', 'STAFF', rightsVersion);
    await updatePermissions('door', permissions);
    await updateRole('door', 'STAFF');
    expect(request.mock.calls.map(([url, options]) => [url, options.method, JSON.parse(options.body)])).toEqual([
      ['/api/business-os/employees/door/permissions', 'POST', { permissions, rightsVersion }],
      ['/api/business-os/employees/door/role', 'PATCH', { role: 'STAFF', rightsVersion }],
      ['/api/business-os/employees/door/permissions', 'POST', { permissions }],
      ['/api/business-os/employees/door/role', 'PATCH', { role: 'STAFF' }],
    ]);
  });

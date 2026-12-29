import { afterEach, describe, expect, it, vi } from 'vitest';
import { changeKitchenTicket, kitchenChangeMessage, reviewedTicket } from './kitchenChange';
import { request } from './apiCore';

vi.mock('./apiCore', async (original) => ({ ...await original(), request: vi.fn() }));

const order = { id: 't-1', businessProfileId: 'shop', locationId: 'osu', status: 'NEW' };
const intent = reviewedTicket({ ...order, employeeId: null, updatedAt: '2026-12-29T14:00:00.000Z' }, 'shop');
const release = { ...intent, how: 'release', locationId: order.locationId, updatedAt: '2026-12-30T16:00:00.123Z' };
afterEach(() => vi.resetAllMocks());

describe('Kitchen handover receipts', () => {
  it('releases only the selected ticket version in the outlet on screen', async () => {
    request.mockResolvedValue({ success: true, released: [order], skipped: 0 });
    await expect(changeKitchenTicket(release)).resolves.toEqual(order);
    expect(request).toHaveBeenCalledWith('/api/business-os/restaurant/kitchen/release', {
      method: 'POST', headers: { 'x-azaman-business': intent.at },
      body: JSON.stringify({ orderIds: [order.id], locationId: 'osu', expectedUpdatedAt: release.updatedAt }),
    });
  });

  it.each([{ updatedAt: undefined }, { locationId: undefined }, { updatedAt: 'bad' }])('rejects an incomplete release before sending (%j)', async (missing) => {
    await expect(changeKitchenTicket({ ...release, ...missing })).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    { skipped: 1, released: [] },
    { skipped: 0, released: [{ ...order, locationId: 'tema' }] },
    { skipped: 0, released: [{ ...order, status: 'HELD' }] },
    { skipped: 0, released: [order, order] },
  ])('does not announce an unconfirmed release (%j)', async (answer) => {
    request.mockResolvedValue({ success: true, ...answer });
    await expect(changeKitchenTicket(release)).rejects.toThrow(/not confirmed/);
  });

  it.each([
    [{ how: 'assign', employeeId: 'chef' }, { employeeId: 'chef', status: 'PREPARING' }, { employeeId: 'other', status: 'PREPARING' }],
    [{ how: 'item', itemId: 'rice', status: 'READY' }, { items: [{ id: 'rice', status: 'READY' }] }, { items: [{ id: 'fufu', status: 'READY' }] }],
    [{ how: 'confirm' }, { status: 'HELD' }, { status: 'PENDING' }],
    [{ how: 'decline' }, { status: 'CANCELLED' }, { status: 'HELD' }],
  ])('checks the actual result for %j', async (action, saved, wrong) => {
    const change = () => changeKitchenTicket({ ...intent, ...action });
    request.mockResolvedValueOnce({ success: true, order: { ...order, ...saved } })
      .mockResolvedValueOnce({ success: true, order: { ...order, ...wrong } })
      .mockResolvedValueOnce({ success: false, order: { ...order, ...saved } });
    await expect(change()).resolves.toMatchObject(saved);
    await expect(change()).rejects.toThrow(/not confirmed/);
    await expect(change()).rejects.toThrow(/not confirmed/);
    expect(request).toHaveBeenCalledTimes(3);
  });

  it('captures the reviewed chef and null outlet before the next ticket update', async () => {
    const displayed = { ...order, status: 'PREPARING', locationId: null, employeeId: 'chef-a', updatedAt: '2026-12-29T16:00:00.010Z' };
    const press = reviewedTicket(displayed, 'shop');
    const saved = { ...displayed, employeeId: 'chef-c' };
    Object.assign(displayed, { employeeId: 'chef-b', updatedAt: '2026-12-29T16:00:01.000Z' });
    request.mockResolvedValue({ success: true, order: saved });
    await expect(changeKitchenTicket({ ...press, how: 'assign', employeeId: 'chef-c' })).resolves.toEqual(saved);
    expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({
      locationId: null, employeeId: 'chef-c', expectedEmployeeId: 'chef-a',
      expectedStatus: 'PREPARING', expectedUpdatedAt: '2026-12-29T16:00:00.010Z',
    });
  });

  it.each([
    { locationId: undefined }, { employeeId: undefined }, { status: 'CANCELLED' }, { updatedAt: 'bad' },
    { businessProfileId: 'another' },
  ])('does not submit an incomplete or mismatched kitchen review (%j)', async (invalid) => {
    const press = reviewedTicket({ ...order, employeeId: null, updatedAt: '2026-12-29T14:00:00.000Z', ...invalid }, 'shop');
    for (const how of ['assign', 'move', 'item']) {
      await expect(changeKitchenTicket({ ...press, how, employeeId: 'chef', status: 'PREPARING', itemId: 'rice' }))
        .rejects.toThrow(/not confirmed/);
    }
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    { how: 'assign', employeeId: 'chef' },
    { how: 'move', status: 'PREPARING' },
    { how: 'item', status: 'PREPARING', itemId: 'rice' },
  ])('cannot confirm a receipt for a different outlet (%j)', async (action) => {
    request.mockResolvedValue({ success: true, order: {
      ...order, locationId: 'elsewhere', employeeId: 'chef', status: 'PREPARING', items: [{ id: 'rice', status: 'PREPARING' }],
    } });
    await expect(changeKitchenTicket({ ...intent, ...action })).rejects.toThrow(/not confirmed/);
  });

  it('does not expose raw server details when the staff member loses access', () => {
    expect(kitchenChangeMessage({ statusCode: 403, code: 'CHEF_NOT_AT_OUTLET' })).toContain('Choose a chef');
    const message = kitchenChangeMessage({ statusCode: 403, message: 'Internal details' });
    expect(message).toMatch(/permission/);
    expect(message).not.toContain('Internal details');
  });
});

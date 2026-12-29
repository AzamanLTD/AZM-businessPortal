import { afterEach, describe, expect, it, vi } from 'vitest';
import { changeKitchenTicket, kitchenChangeMessage } from './kitchenChange';
import { request } from './apiCore';

vi.mock('./apiCore', async (original) => ({ ...await original(), request: vi.fn() }));

const order = { id: 't-1', businessProfileId: 'shop', locationId: 'osu', status: 'NEW' };
const intent = { at: 'shop', orderId: order.id };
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
    [{ how: 'assign', employeeId: 'chef' }, { employeeId: 'chef' }, { employeeId: 'other' }],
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

  it('does not expose raw server details when the staff member loses access', () => {
    const message = kitchenChangeMessage({ statusCode: 403, message: 'Internal details' });
    expect(message).toMatch(/permission/);
    expect(message).not.toContain('Internal details');
  });
});

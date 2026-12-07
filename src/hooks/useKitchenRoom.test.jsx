// The kitchen room: joined on mount with the server's answer, joined again on
// every reconnect, left on unmount; live only while connected and accepted.
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const fake = { socket: null };
vi.mock('@/lib/socket', () => ({ getSocket: () => fake.socket }));

const { useKitchenRoom } = await import('./useKitchenRoom');

function fakeSocket({ connected = true, answer = { ok: true, rooms: ['kitchen'] } } = {}) {
  const handlers = new Map();
  const emitted = [];
  const socket = {
    connected,
    on: (name, fn) => { handlers.set(name, [...(handlers.get(name) || []), fn]); },
    off: (name, fn) => { handlers.set(name, (handlers.get(name) || []).filter((f) => f !== fn)); },
    emit: (name, payload, ack) => { emitted.push([name, payload]); if (name === 'join_business_kitchen') ack?.(socket.answer); },
    fire: (name, payload) => (handlers.get(name) || []).forEach((fn) => fn(payload)),
    listeners: (name) => (handlers.get(name) || []).length,
    answer,
    emitted,
  };
  return socket;
}

afterEach(() => { cleanup(); fake.socket = null; });

describe('the kitchen room', () => {
  it('joins on mount and is live once the server says yes', () => {
    fake.socket = fakeSocket();
    const { result } = renderHook(() => useKitchenRoom({ enabled: true }));
    expect(fake.socket.emitted[0]).toEqual(['join_business_kitchen', {}]);
    expect(result.current.live).toBe(true);
  });

  it('joins the branch room when given a branch', () => {
    fake.socket = fakeSocket();
    renderHook(() => useKitchenRoom({ enabled: true, locationId: 'L1' }));
    expect(fake.socket.emitted[0]).toEqual(['join_business_kitchen', { locationId: 'L1' }]);
  });

  it('is not live when the join is refused, so the page keeps polling', () => {
    fake.socket = fakeSocket({ answer: { ok: false, code: 'FORBIDDEN' } });
    const { result } = renderHook(() => useKitchenRoom({ enabled: true }));
    expect(result.current.live).toBe(false);
  });

  it('drops to not live on a disconnect and joins again on every reconnect', () => {
    fake.socket = fakeSocket();
    const { result } = renderHook(() => useKitchenRoom({ enabled: true }));
    act(() => { fake.socket.connected = false; fake.socket.fire('disconnect'); });
    expect(result.current.live).toBe(false);
    act(() => { fake.socket.connected = true; fake.socket.fire('connect'); });
    expect(fake.socket.emitted.filter(([n]) => n === 'join_business_kitchen')).toHaveLength(2);
    expect(result.current.live).toBe(true);
  });

  it('hands each kitchen event to the page, and leaves the room and its listeners on unmount', () => {
    fake.socket = fakeSocket();
    const heard = [];
    const { unmount } = renderHook(() => useKitchenRoom({ enabled: true, onEvent: (name, payload) => heard.push([name, payload.order?.id]) }));
    act(() => { fake.socket.fire('kds_new_order', { order: { id: 'k1' } }); fake.socket.fire('kds_pass_ready', { order: { id: 'k2' } }); });
    expect(heard).toEqual([['kds_new_order', 'k1'], ['kds_pass_ready', 'k2']]);
    unmount();
    expect(fake.socket.emitted.at(-1)).toEqual(['leave_business_kitchen', {}]);
    expect(fake.socket.listeners('kds_new_order')).toBe(0);
    expect(fake.socket.listeners('connect')).toBe(0);
  });

  it('stays in the room while another screen still shows the kitchen', () => {
    fake.socket = fakeSocket();
    const one = renderHook(() => useKitchenRoom({ enabled: true }));
    const two = renderHook(() => useKitchenRoom({ enabled: true }));
    one.unmount();
    expect(fake.socket.emitted.some(([n]) => n === 'leave_business_kitchen')).toBe(false);
    two.unmount();
    expect(fake.socket.emitted.filter(([n]) => n === 'leave_business_kitchen')).toHaveLength(1);
  });

  it('asks nothing with no socket, or when the screen may not see the kitchen', () => {
    const { result } = renderHook(() => useKitchenRoom({ enabled: true }));
    expect(result.current.live).toBe(false);
    fake.socket = fakeSocket();
    renderHook(() => useKitchenRoom({ enabled: false }));
    expect(fake.socket.emitted).toEqual([]);
  });
});

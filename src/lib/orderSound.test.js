import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FLOOR_NOTES } from './floorAlertSound';
import {
  DEFAULT_VOLUME, ORDER_NOTES, RINGS_APART, getOrderSound, muteOrderSound, resetOrderSound, ringNewOrder, setOrderVolume,
  subscribeOrderSound, testOrderSound, turnOrderSoundOn, wakeOrderSound,
} from './orderSound';
import { installFakeAudio } from '@/test/fakeAudio';

let audio;
let leave;
const open = (options) => { audio = installFakeAudio(options); leave = subscribeOrderSound(() => {}); };
const reload = () => { leave(); resetOrderSound(); leave = subscribeOrderSound(() => {}); };

beforeEach(() => { localStorage.clear(); resetOrderSound(); });
afterEach(() => { leave?.(); leave = null; audio?.remove(); resetOrderSound(); localStorage.clear(); });

describe('the new order sound', () => {
  it('is not the floor alert', () => {
    expect(ORDER_NOTES.map((n) => n.hz)).not.toEqual(FLOOR_NOTES.map((n) => n.hz));
  });

  it('says it is blocked until the page is touched, and rings after', async () => {
    open();
    expect(getOrderSound()).toMatchObject({ status: 'blocked', volume: DEFAULT_VOLUME, asked: false });
    expect(ringNewOrder()).toBe(false);
    audio.allowed = true;
    window.dispatchEvent(new Event('pointerdown'));
    await vi.waitFor(() => expect(getOrderSound()).toMatchObject({ status: 'on', asked: true }));
    expect(ringNewOrder()).toBe(true);
    expect(audio.chimes).toBe(1);
  });

  it('stays blocked, and says so, when the browser refuses', async () => {
    vi.useFakeTimers();
    try {
      open();
      const answer = wakeOrderSound();
      await vi.advanceTimersByTimeAsync(1_100);
      expect(await answer).toBe(false);
      expect(getOrderSound()).toMatchObject({ status: 'blocked', asked: false });
    } finally { vi.useRealTimers(); }
  });

  it('remembers volume and mute on this device', async () => {
    open({ running: true });
    setOrderVolume(30);
    muteOrderSound();
    reload();
    expect(getOrderSound()).toMatchObject({ status: 'muted', volume: 30, muted: true });
    expect(ringNewOrder()).toBe(false);
    await turnOrderSoundOn();
    expect(getOrderSound()).toMatchObject({ status: 'on', volume: 30 });
    expect(audio.chimes).toBe(1);
  });

  it('plays louder with more volume, and nothing at none', () => {
    open({ running: true });
    setOrderVolume(20); ringNewOrder(1_000_000);
    const quiet = Math.max(...audio.peaks);
    audio.peaks.length = 0;
    setOrderVolume(100); ringNewOrder(2_000_000);
    expect(Math.max(...audio.peaks)).toBeGreaterThan(quiet);
    setOrderVolume(0);
    expect(getOrderSound().status).toBe('muted');
  });

  it('lets the test be heard while muted', async () => {
    open({ running: true });
    muteOrderSound();
    expect(await testOrderSound()).toBe(true);
    expect(audio.chimes).toBe(1);
    expect(getOrderSound().status).toBe('muted');
  });

  it('rings once for two boards that hear of an order together', () => {
    open({ running: true });
    expect(ringNewOrder(5_000_000)).toBe(true);
    expect(ringNewOrder(5_000_000 + RINGS_APART - 1)).toBe(false);
    expect(ringNewOrder(5_000_000 + RINGS_APART)).toBe(true);
  });

  it('keeps a shop that had turned the old buzz off quiet', () => {
    localStorage.setItem('az.shopOrders.sound', 'off');
    open({ running: true });
    expect(getOrderSound().status).toBe('muted');
  });

  it('says so when the browser has no sound', () => {
    leave = subscribeOrderSound(() => {});
    expect(getOrderSound().status).toBe('unsupported');
    expect(ringNewOrder()).toBe(false);
  });
});

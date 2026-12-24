// The new-order notice and its ringing, as a board uses them: rows from the
// server go in, chimes and words come out. The clock and the audio are stand-ins.
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LazyMotion, domAnimation } from 'motion/react';

import { NewOrderNotice, OrderSoundControl, OrderSoundQuestion } from '@/components/orders/NewOrderAlert';
import { RING_EVERY, RING_SLOWER, RINGS_BEFORE_SLOWER, useNewOrderAlert } from '@/hooks/useNewOrderAlert';
import { forgetSeen } from '@/lib/newOrders';
import { muteOrderSound, resetOrderSound } from '@/lib/orderSound';
import { installFakeAudio } from './fakeAudio';

const NOW = Date.parse('2026-12-24T12:00:00Z');
const row = (id, minutesAgo = 1) => ({ id, at: new Date(NOW - minutesAgo * 60_000).toISOString(), label: `Order ${id}` });
let audio;
let board;

function Board(props) {
  board = useNewOrderAlert({ board: 'orders', businessId: 'b1', ...props });
  return <><OrderSoundQuestion /><OrderSoundControl /><NewOrderNotice fresh={board.fresh} onGotIt={board.gotIt} /></>;
}
const tree = (props) => <LazyMotion features={domAnimation}><Board {...props} /></LazyMotion>;
const open = (props) => { const view = render(tree(props)); return (next) => view.rerender(tree(next)); };
const wait = (ms) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  localStorage.clear(); forgetSeen(); resetOrderSound();
  audio = installFakeAudio({ running: true });
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
});
afterEach(() => { cleanup(); audio.remove(); resetOrderSound(); forgetSeen(); localStorage.clear(); vi.useRealTimers(); });

describe('a new order', () => {
  it('rings at once, again gently, slower later, and stops at “Got it”', async () => {
    open({ rows: [row('a')] });
    expect(audio.chimes).toBe(1);
    await wait(RING_EVERY);
    expect(audio.chimes).toBe(2);
    await wait(RING_EVERY * (RINGS_BEFORE_SLOWER - 1));
    expect(audio.chimes).toBe(1 + RINGS_BEFORE_SLOWER);
    await wait(RING_EVERY);
    expect(audio.chimes).toBe(1 + RINGS_BEFORE_SLOWER);
    await wait(RING_SLOWER - RING_EVERY);
    expect(audio.chimes).toBe(2 + RINGS_BEFORE_SLOWER);
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
    expect(screen.queryByTestId('new-order-notice')).toBeNull();
    await wait(RING_SLOWER * 3);
    expect(audio.chimes).toBe(2 + RINGS_BEFORE_SLOWER);
  });

  it('is shown and said in words with the sound off', () => {
    muteOrderSound();
    open({ rows: [row('a'), row('b')] });
    expect(audio.chimes).toBe(0);
    expect(screen.getByTestId('new-order-notice')).toHaveTextContent('2 new orders');
    expect(screen.getByTestId('new-order-notice')).toHaveTextContent('Order a');
    expect(screen.getByTestId('new-order-heard')).toHaveTextContent('2 new orders. Order a. Order b');
    expect(screen.getByTestId('order-sound-state')).toHaveTextContent('Sound off');
  });

  it('does not ring again after a reload once it was answered, and rings for what came meanwhile', async () => {
    open({ rows: [row('a')] });
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
    cleanup(); forgetSeen(); resetOrderSound();
    await wait(60_000);
    const before = audio.chimes;
    const show = open({ rows: [row('a')] });
    expect(audio.chimes).toBe(before);
    show({ rows: [row('a'), row('while-away', 45)] });
    expect(audio.chimes).toBe(before + 1);
    expect(screen.getByTestId('new-order-notice')).toHaveTextContent('1 new order');
  });

  it('stops when somebody else starts it, and stays quiet while the list is not known', async () => {
    const show = open({ rows: undefined });
    expect(audio.chimes).toBe(0);
    show({ rows: [row('a')] });
    expect(audio.chimes).toBe(1);
    show({ rows: [] });
    await wait(RING_SLOWER);
    expect(audio.chimes).toBe(1);
    expect(screen.queryByTestId('new-order-notice')).toBeNull();
  });

  it('rings once for a live message and the list that follows it', async () => {
    const show = open({ rows: [] });
    act(() => board.announce('a'));
    expect(audio.chimes).toBe(1);
    await wait(4_000);
    show({ rows: [row('a')] });
    expect(audio.chimes).toBe(1);
    act(() => board.gotIt());
    act(() => board.announce('a'));
    await wait(RING_SLOWER);
    expect(audio.chimes).toBe(1);
  });

  it('does not keep ringing from a folded page, and shows the order when it is opened', async () => {
    const show = open({ rows: [], active: false });
    act(() => board.announce('a'));
    expect(audio.chimes).toBe(1);
    await wait(RING_SLOWER);
    expect(audio.chimes).toBe(1);
    show({ rows: [row('a')], active: true });
    expect(screen.getByTestId('new-order-notice')).toBeTruthy();
    await wait(RING_EVERY);
    expect(audio.chimes).toBe(2);
  });

  it('does not carry one business into another', () => {
    const show = open({ rows: [row('a')] });
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
    show({ rows: [row('z')], businessId: 'b2' });
    expect(screen.getByTestId('new-order-notice')).toHaveTextContent('Order z');
  });

  it('moves only as much as the person allows', () => {
    window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
    open({ rows: [row('a')] });
    expect(screen.getByTestId('new-order-notice')).toHaveAttribute('data-tier', 'still');
  });
});

describe('the leave to make a sound', () => {
  beforeEach(() => { audio.remove(); resetOrderSound(); audio = installFakeAudio(); });

  it('is asked once, and an order already waiting rings when it is given', async () => {
    open({ rows: [row('a')] });
    expect(audio.chimes).toBe(0);
    expect(screen.getByTestId('order-sound-state')).toHaveTextContent('Sound off: tap to turn on');
    audio.allowed = true;
    fireEvent.click(screen.getByRole('button', { name: 'Turn on sound' }));
    await wait(10);
    expect(audio.chimes).toBe(1);
    expect(screen.queryByTestId('order-sound-question')).toBeNull();
    expect(screen.getByTestId('order-sound-state')).toHaveTextContent('Sound on');

    cleanup(); resetOrderSound(); audio.allowed = false;
    open({ rows: [] });
    expect(screen.queryByTestId('order-sound-question')).toBeNull();
    expect(screen.getByTestId('order-sound-state')).toHaveTextContent('Sound off: tap to turn on');
  });

  it('is taken from the first press anywhere on the page', async () => {
    open({ rows: [row('a')] });
    audio.allowed = true;
    fireEvent.click(document.body);
    await wait(10);
    expect(audio.chimes).toBe(1);
    expect(screen.getByTestId('order-sound-state')).toHaveTextContent('Sound on');
  });

  it('may be refused, and the page keeps saying the sound is off', async () => {
    open({ rows: [] });
    audio.allowed = true;
    const no = screen.getByRole('button', { name: 'Keep it off' });
    fireEvent.pointerDown(no);
    fireEvent.click(no);
    await wait(10);
    expect(audio.chimes).toBe(0);
    expect(screen.queryByTestId('order-sound-question')).toBeNull();
    expect(screen.getByTestId('order-sound-state')).toHaveTextContent('Sound off');
  });

  it('says so when a test could not be heard', async () => {
    muteOrderSound();
    open({ rows: [] });
    fireEvent.click(screen.getByTestId('order-sound-state'));
    fireEvent.click(screen.getByRole('button', { name: 'Play a test' }));
    await wait(1_100);
    expect(screen.getByRole('alert')).toHaveTextContent('did not let the sound play');
    audio.allowed = true;
    fireEvent.click(screen.getByRole('button', { name: 'Play a test' }));
    await wait(10);
    expect(audio.chimes).toBe(1);
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.change(screen.getByRole('slider'), { target: { value: '40' } });
    expect(screen.getByText('Volume: 40%')).toBeTruthy();
  });
});

// Shared bills at the counter: the guests at a table, who ordered each line,
// each person's part of the bill and who paid it ("Paid by @kofi for @ama"),
// read from the shapes GET /api/dine-in/tabs and /tabs/:id really send
// (AZM-backend feat/shared-bills: money as cedi strings).
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';

import TabPanel from './TabPanel';
import { canSendCediBill, orderedBy, sharedBillOf, tableGuests } from '@/lib/counterModel';

const ama = { id: 7, username: 'ama', profilePictureUrl: null };
const kofi = { id: 9, username: 'kofi', profilePictureUrl: null };

const tab = (over = {}) => ({
  id: 'tab-1', status: 'FINALIZED', currency: 'GHS', customerId: 7, customer: { id: 7, username: 'ama' },
  tableId: 'tb-4', table: { label: 'Table 4' }, sharedBillsEnabled: true,
  items: [
    { id: 'i1', name: 'Jollof', quantity: 1, lineTotalGhs: '85.00', addedBy: 7 },
    { id: 'i2', name: 'Banku & tilapia', quantity: 1, lineTotalGhs: '120.00', addedBy: 9 },
    { id: 'i3', name: 'Sobolo', quantity: 2, lineTotalGhs: '30.00', addedBy: 501 },
  ],
  guests: [{ ...kofi, status: 'ACTIVE', joinedAt: '2026-12-07T12:00:00Z' }, { id: 11, username: 'esi', status: 'REMOVED' }],
  sharedBill: {
    id: 'b1', splitMode: 'BY_ITEM', status: 'OPEN', currency: 'GHS',
    totalGhs: '270.25', paidGhs: '140.13', remainingGhs: '130.12', locked: true,
    shares: [
      { id: 's1', person: ama, amountGhs: '140.13', status: 'PAID', paidBy: kofi, paidFor: ama, paidByFriend: true, paymentId: 'p1', receiptRef: 'SB-AAA111' },
      { id: 's2', person: kofi, amountGhs: '130.12', status: 'UNPAID', paidBy: null, paidFor: null, paidByFriend: false },
    ],
    payments: [
      { id: 'p1', receiptRef: 'SB-AAA111', shareId: 's1', amountGhs: '140.13', paidBy: kofi, paidFor: ama, onBehalf: true, feeGhs: '2.10', businessReceivesGhs: '138.03' },
    ],
  },
  ...over,
});

const panel = (t, extra = {}) => render(
  <TabPanel tab={t} loading={false} failed={false} round={[]} note="" onNote={() => {}} onQuantity={() => {}}
    onClearRound={() => {}} taxPreset={null} can={{ manage: true, cash: true, kitchen: true }}
    busy={{ adding: false, billing: false }} onAdd={() => {}} onCash={() => {}} onSendBill={() => {}}
    onNew={() => {}} tableLabels={{}} {...extra} />,
);

describe('shared bill model', () => {
  it('lists only the guests still at the table', () => {
    expect(tableGuests(tab()).map((g) => g.username)).toEqual(['kofi']);
    expect(tableGuests({})).toEqual([]);
  });

  it('says who ordered a line: host, guest, or nobody for a waiter\'s line', () => {
    const t = tab();
    expect(orderedBy(t, t.items[0])).toBe('@ama');
    expect(orderedBy(t, t.items[1])).toBe('@kofi');
    expect(orderedBy(t, t.items[2])).toBeNull();
    // Alone at the table: no names on lines.
    expect(orderedBy({ ...t, guests: [] }, t.items[0])).toBeNull();
  });

  it('reads parts and payments exactly, in pesewas, and says who paid for whom', () => {
    const b = sharedBillOf(tab());
    expect(b.split).toBe('Split by item');
    expect(b.total).toBe(27025n);
    expect(b.remaining).toBe(13012n);
    expect(b.shares.map((s) => s.line)).toEqual(['Paid by @kofi for @ama', 'To pay']);
    expect(b.payments[0]).toMatchObject({ line: 'Paid by @kofi for @ama', amount: 14013n, fee: 210n, business: 13803n });
    expect(sharedBillOf({ sharedBill: null })).toBeNull();
  });

  it('a cedi tab can go to the app only while shared bills are on, never a walk-in', () => {
    const open = tab({ status: 'OPEN', sharedBill: null });
    expect(canSendCediBill(open)).toBe(true);
    expect(canSendCediBill({ ...open, sharedBillsEnabled: false })).toBe(false);
    expect(canSendCediBill({ ...open, sharedBillsEnabled: undefined })).toBe(false);
    expect(canSendCediBill({ ...open, customerId: null, customer: null, guestLabel: 'Table 2' })).toBe(false);
    expect(canSendCediBill({ ...open, currency: 'USDC' })).toBe(false);
  });
});

describe('the ticket with a shared table', () => {
  it('shows the guests, who ordered, each part and who paid it', () => {
    panel(tab());
    expect(screen.getByTestId('tab-guests').textContent).toContain('@ama (host), @kofi');
    expect(screen.getByTestId('tab-line-by-i2').textContent).toBe('@kofi');
    expect(screen.queryByTestId('tab-line-by-i3')).toBeNull();
    expect(screen.getByTestId('tab-share-s1').textContent).toContain('Paid by @kofi for @ama');
    expect(screen.getByTestId('tab-share-s2').textContent).toContain('To pay');
    expect(screen.getByTestId('tab-shared-payment-p1').textContent).toContain('GH₵ 138.03 to you after the GH₵ 2.10 fee');
    expect(screen.getByTestId('tab-bill-remaining').textContent).toContain('GH₵ 130.12');
    // A cedi bill is never shown in dollars.
    expect(screen.queryByTestId('tab-bill')).toBeNull();
  });

  it('offers to send an open cedi table bill to the app to split, beside cash', () => {
    const onSendBill = vi.fn();
    panel(tab({ status: 'OPEN', sharedBill: null }), { onSendBill });
    expect(screen.getByTestId('close-with-cash')).toBeTruthy();
    fireEvent.click(screen.getByTestId('send-cedi-bill'));
    expect(onSendBill).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('send-cedi-bill').textContent).toContain('to split');
  });

  it('with shared bills off, an open cedi tab is closed with cash only, as before', () => {
    panel(tab({ status: 'OPEN', sharedBill: null, guests: [], sharedBillsEnabled: false }));
    expect(screen.queryByTestId('send-cedi-bill')).toBeNull();
    expect(screen.queryByTestId('tab-guests')).toBeNull();
    expect(screen.queryByTestId('tab-shared-bill')).toBeNull();
  });
});

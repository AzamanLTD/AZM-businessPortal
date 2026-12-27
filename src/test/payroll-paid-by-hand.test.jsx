/**
 * Wages the business pays itself (cash, mobile money, bank) are marked as paid
 * on the payroll page. Server: POST /api/business-os/payroll/paid-by-hand
 * { how, records: [{ id, net }] } -> { results: [{ id, status, record | code, message }] }
 * and POST /payroll/:id/not-paid. No money moves, so neither waits for the
 * server switch that pays people from here.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const world = vi.hoisted(() => ({ rights: null, records: [] }));

vi.mock('@/lib/moneyActions', () => ({ useMoneyActions: () => ({ payrollDisburse: false, earlyWageWithdraw: false }) }));
vi.mock('@/hooks/usePermission', () => ({
  usePermission: () => ({ hasPermission: (p) => !world.rights || world.rights.includes(p), status: 'resolved', isOwner: !world.rights }),
}));
vi.mock('@/lib/marketplaceApi', () => ({
  payrollApi: {
    summary: vi.fn(async () => ({ success: true, summary: { totalEmployees: 3, pending: 2, processed: 1, failed: 0, pay: { currency: 'GHS', net: '3500.50', gross: '3500.50', overtime: '0.00', takenEarly: '0.00', approximate: false, withoutFigure: 0 } } })),
    list: vi.fn(async () => ({ success: true, records: world.records })),
    process: vi.fn(), disburse: vi.fn(), paidByHand: vi.fn(), notPaid: vi.fn(),
  },
  ewaApi: { summary: vi.fn(), eligibility: vi.fn(), history: vi.fn(), withdraw: vi.fn() },
}));
vi.mock('@/lib/toast', () => ({ toast: { go: vi.fn(), stop: vi.fn(), neutral: vi.fn() }, ToastHost: () => null }));

import { toast } from '@/lib/toast';
import { payrollApi } from '@/lib/marketplaceApi';
import Payroll from '@/pages/employees/Payroll';

const slip = (id, username, net, more = {}) => ({
  id, status: 'PENDING', payrollType: 'SALARY', period: '2026-12', grossAmount: '100', netAmount: '100', baseAmount: '100',
  pay: { currency: 'GHS', gross: net, net, base: net, overtime: '0.00', takenEarly: '0.00', approximate: false },
  breakdown: {}, employee: { role: 'STAFF', title: 'Cook', user: { username } }, ...more,
});
const open = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter><Payroll /></MemoryRouter>
  </QueryClientProvider>,
);

beforeEach(() => {
  vi.clearAllMocks();
  world.rights = null;
  world.records = [slip('p1', 'ama', '2000.00'), slip('p2', 'kofi', '1500.50'), slip('p3', 'esi', '900.00', { status: 'PROCESSED', paidAt: '2026-12-26T10:00:00Z', breakdown: { paidByHand: { how: 'MOMO', at: '2026-12-26T10:00:00Z' } } })];
});

describe('Wages the business paid itself', () => {
  it('asks only how it was paid, and sends the figure that was on the screen', async () => {
    payrollApi.paidByHand.mockResolvedValue({ success: true, results: [{ id: 'p1', status: 'paid', record: {} }] });
    open();
    fireEvent.click(await screen.findByRole('button', { name: /Mark ama as paid/i }));
    const question = await screen.findByTestId('how-paid');
    expect(question.textContent).toMatch(/2,000\.00/);
    fireEvent.click(within(question).getByRole('button', { name: 'Cash' }));
    await waitFor(() => expect(toast.go).toHaveBeenCalled());
    expect(payrollApi.paidByHand).toHaveBeenCalledWith({ how: 'CASH', records: [{ id: 'p1', net: '2000.00' }] });
    expect(payrollApi.disburse).not.toHaveBeenCalled();
    await waitFor(() => expect(payrollApi.list).toHaveBeenCalledTimes(2)); // read again from the server
  });

  it('marks everyone who waits at once, and says who was refused in the server’s words', async () => {
    payrollApi.paidByHand.mockResolvedValue({ success: true, results: [{ id: 'p1', status: 'paid', record: {} }, { id: 'p2', status: 'refused', code: 'WAGES_CHANGED', message: 'The pay was worked out again. Look at the new figure first.' }] });
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Mark all as paid' }));
    const question = await screen.findByTestId('how-paid');
    expect(question.textContent).toMatch(/2 people/);
    expect(question.textContent).toMatch(/3,500\.50/);
    fireEvent.click(within(question).getByRole('button', { name: 'Bank' }));
    await waitFor(() => expect(toast.stop).toHaveBeenCalledWith('1 of 2 marked as paid', { description: 'The pay was worked out again. Look at the new figure first.' }));
    expect(payrollApi.paidByHand.mock.calls[0][0].records.map((r) => r.id)).toEqual(['p1', 'p2']);
    expect(toast.go).not.toHaveBeenCalled();
  });

  it('does not call a lost answer a failure', async () => {
    payrollApi.paidByHand.mockRejectedValue(new TypeError('fetch aborted'));
    open();
    fireEvent.click(await screen.findByRole('button', { name: /Mark ama as paid/i }));
    fireEvent.click(within(await screen.findByTestId('how-paid')).getByRole('button', { name: 'Mobile money' }));
    await waitFor(() => expect(toast.stop).toHaveBeenCalled());
    expect(toast.stop.mock.calls[0][0]).toBe('No answer from Azaman');
    expect(toast.stop.mock.calls[0][1].description).toMatch(/may have been saved/);
  });

  it('says how a wage was paid, and takes it back when it was not', async () => {
    payrollApi.notPaid.mockResolvedValue({ success: true, record: {} });
    open();
    expect(await screen.findByText('by you, by mobile money')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /View breakdown for esi/i }));
    fireEvent.click(await screen.findByRole('button', { name: 'Not paid after all' }));
    await waitFor(() => expect(payrollApi.notPaid).toHaveBeenCalledWith('p3'));
    await waitFor(() => expect(toast.go).toHaveBeenCalled());
  });

  it('adds the cedis up as the server did, also when one person was agreed in USDC', async () => {
    payrollApi.summary.mockResolvedValueOnce({ success: true, summary: { totalEmployees: 2, pending: 2, processed: 0, failed: 0, totalNet: '300', pay: { net: '4700.50', gross: '4700.50', overtime: '0.00', takenEarly: '0.00', approximate: true, withoutFigure: 0 } } });
    open();
    await waitFor(() => expect(screen.getByTestId('payroll-net').textContent).toMatch(/≈ GH₵ 4,700\.50/));
    expect(screen.getByTestId('payroll-overtime').textContent).toMatch(/Overtime\s*GH₵ 0\.00/);
  });

  it('offers nothing where the cedis are not known, or to someone without the right', async () => {
    world.records = [slip('p1', 'ama', '2000.00', { pay: { net: '2000.00', approximate: true } }), slip('p2', 'kofi', null), slip('p4', 'yaw', '-20.00')];
    const first = open();
    await screen.findByRole('button', { name: /View breakdown for kofi/i });
    expect(screen.queryByRole('button', { name: /as paid/i })).toBeNull();
    first.unmount();
    world.records = [slip('p1', 'ama', '2000.00'), slip('p2', 'kofi', '1500.50')];
    world.rights = ['payroll.view'];
    open();
    await screen.findByRole('button', { name: /View breakdown for kofi/i });
    expect(screen.queryByRole('button', { name: /as paid/i })).toBeNull();
  });
});

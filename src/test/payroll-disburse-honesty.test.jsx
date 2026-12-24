import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render as rtlRender, screen, waitFor, fireEvent, act, cleanup } from '@testing-library/react';
import { createElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// ─────────────────────────────────────────────────────────────────────────────
// Payroll disbursement honesty (Financial-Action Integrity milestone, follow-up
// to PR #115's flagged remaining risks).
//
// Backend contract (AZM-backend main, read-only):
//  POST /api/business-os/payroll/disburse (requirePermission('payroll.disburse'))
//  - { payrollId } → { success: true, result: <settled record> } — settles
//    synchronously inside a transaction guarded by an atomic claim
//    ("Payroll already disbursed or not pending."), so a duplicate settle is
//    refused by the server, never double-paid.
//  - { period } → { success: true, results: [{ payrollId, status, error? }] }
//    — per-item outcomes; HTTP 200 even when every item fails.
//  The businessOS wrap maps thrown errors to err.statusCode||400 with the
//  server's own message in err.message.
//
// Old portal behavior under test (the defects):
//  - Promise.all fan-out aborted at first rejection → committed disbursements
//    reported as failures ("Failed to disburse some or all payments"), typed
//    server refusals erased.
//  - Single disburse: blanket 'Disbursement failed' hid the server's typed
//    refusal messages; unknown outcomes (no HTTP answer) were called failures.
//  - toast.warning(...) never existed on the toast API (latent TypeError).
//  - financeApi.payOut was dead code (defined, never called) — removed.
// ─────────────────────────────────────────────────────────────────────────────

const apiState = { disburseImpl: null, disburseCalls: [] };

// A record as GET /payroll sends it (routes/businessOSRoutes.js, payrollService.getPayrollRecords):
// status is PENDING until it is disbursed; the person is only a username.
const pendingRecord = (id, username) => ({
  id,
  status: 'PENDING',
  payrollType: 'SALARY',
  grossAmount: 120,
  baseAmount: 120,
  overtimeAmount: 0,
  deductionAmount: 10,
  taxAmount: 0,
  ewaDeduction: 0,
  netAmount: 110,
  period: '2026-10',
  employee: { role: 'CHEF', title: 'Cook', user: { username, email: `${username}@chefabby.example` } },
});

// These tests are about paying out, so the server says it runs both.
vi.mock('@/lib/moneyActions', () => ({ useMoneyActions: () => ({ payrollDisburse: true, earlyWageWithdraw: true }) }));

vi.mock('@/hooks/usePermission', () => ({
  usePermission: () => ({ hasPermission: () => true, status: 'resolved', isOwner: true }),
}));

vi.mock('@/lib/marketplaceApi', () => ({
  payrollApi: {
    summary: vi.fn(async () => ({ success: true, summary: { period: '2026-10', totalEmployees: 2, totalGross: 240, totalNet: 220, totalEwa: 0, totalOvertime: 0, pending: 2, processed: 0, failed: 0 } })),
    list: vi.fn(async () => ({ success: true, records: [pendingRecord('pr-1', 'ama.mensah'), pendingRecord('pr-2', 'kofi.boateng')] })),
    process: vi.fn(async () => ({ success: true, results: [] })),
    disburse: vi.fn((payload) => {
      apiState.disburseCalls.push(payload);
      return apiState.disburseImpl(payload, apiState.disburseCalls.length);
    }),
  },
  ewaApi: {
    summary: vi.fn(async () => ({ success: true, summary: { totalEmployees: 0, totalAccrued: 0, totalWithdrawn: 0, totalOutstanding: 0, employees: [] } })),
    eligibility: vi.fn(async () => ({ success: true, eligibility: { eligible: false, reason: 'Employee is not active.' } })),
    history: vi.fn(async () => ({ success: true, history: [] })),
    withdraw: vi.fn(),
  },
  financeApi: { payoutDestinations: vi.fn() },
}));

vi.mock('@/lib/toast', () => ({
  toast: { go: vi.fn(), stop: vi.fn(), neutral: vi.fn() },
  ToastHost: () => null,
}));

vi.mock('@/components/instrument', async (importOriginal) => {
  const actual = await importOriginal();
  const React = await import('react');
  return {
    ...actual,
    Dialog: ({ open, onClose, title, children }) =>
      open ? React.createElement('div', { 'data-testid': 'dialog' },
        React.createElement('h3', null, title),
        React.createElement('button', { onClick: onClose }, 'dialog-close'),
        children) : null,
  };
});

import { toast } from '@/lib/toast';
import { financeApi } from '@/lib/marketplaceApi';
import Payroll from '@/pages/employees/Payroll';

// The page reads through react-query and its head needs a router, so every
// render gets a fresh client and a router. The kit itself is the real one;
// only the dialog is a plain element (no exit animation to wait for).
const render = (ui) => rtlRender(createElement(
  QueryClientProvider, { client: new QueryClient({ defaultOptions: { queries: { retry: false } } }) },
  createElement(MemoryRouter, null, ui),
));

function stopTexts() { return toast.stop.mock.calls.map(c => String(c[0])); }

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  apiState.disburseCalls = [];
  apiState.disburseImpl = null;
  render(createElement(Payroll));
});

describe('Payroll disburse-all — honest fan-out reporting', () => {
  it('reports ALL from the server when every pending payment settles, one call per record', async () => {
    apiState.disburseImpl = async () => ({ success: true, result: { id: 'x' } });
    await waitFor(() => screen.getByText('Disburse all pending payments'));
    await act(async () => { fireEvent.click(screen.getByText('Disburse all pending payments')); });

    await waitFor(() => expect(toast.go).toHaveBeenCalled());
    expect(toast.go.mock.calls[0][0]).toBe('All 2 pending payroll payments disbursed per the server');
    expect(apiState.disburseCalls.map(c => c.payrollId).sort()).toEqual(['pr-1', 'pr-2']);
  });

  it('a partial refusal reports the exact settled/refused split and the SERVER message — committed payments are not called failures', async () => {
    apiState.disburseImpl = async (payload) => {
      if (payload.payrollId === 'pr-2') {
        throw Object.assign(new Error('Payroll already disbursed or not pending.'), { statusCode: 400 });
      }
      return { success: true, result: { id: payload.payrollId } };
    };
    await waitFor(() => screen.getByText('Disburse all pending payments'));
    await act(async () => { fireEvent.click(screen.getByText('Disburse all pending payments')); });

    await waitFor(() => expect(toast.stop).toHaveBeenCalled());
    const title = stopTexts()[0];
    expect(title).toBe('1 of 2 payroll payments disbursed — 1 refused');
    const desc = toast.stop.mock.calls[0][1]?.description || '';
    expect(desc).toContain('Payroll already disbursed or not pending.');
    // the old blanket lie is gone
    expect(stopTexts()).not.toContain('Failed to disburse some or all payments');
  });

  it('an UNKNOWN outcome (no HTTP answer) is never called a failure — and states the server blocks double settlement', async () => {
    apiState.disburseImpl = async (payload) => {
      if (payload.payrollId === 'pr-2') throw new TypeError('fetch aborted'); // no statusCode
      return { success: true, result: { id: payload.payrollId } };
    };
    await waitFor(() => screen.getByText('Disburse all pending payments'));
    await act(async () => { fireEvent.click(screen.getByText('Disburse all pending payments')); });

    await waitFor(() => expect(toast.stop).toHaveBeenCalled());
    const title = stopTexts()[0];
    expect(title).toBe('1 of 2 payroll payments confirmed — 1 with unknown outcome');
    const desc = toast.stop.mock.calls[0][1]?.description || '';
    expect(desc).toMatch(/may have gone through/i);
    expect(desc).toMatch(/refuses to settle an already-disbursed payroll twice/i);
  });
});

describe('Payroll single disburse — honest single-payout reporting', () => {
  it('surfaces the SERVER refusal message instead of a blanket failure', async () => {
    apiState.disburseImpl = async () => {
      throw Object.assign(
        new Error('Payroll payment preference MOMO has no authoritative settlement path; it was not settled.'),
        { statusCode: 400 },
      );
    };
    await waitFor(() => screen.getAllByText('Disburse').length > 0);
    await act(async () => { fireEvent.click(screen.getAllByText('Disburse')[0]); });

    await waitFor(() => expect(toast.stop).toHaveBeenCalled());
    expect(stopTexts()[0]).toContain('no authoritative settlement path');
    expect(stopTexts()).not.toContain('Disbursement failed');
  });

  it('an unknown outcome is never called a failure for a single disbursement either', async () => {
    apiState.disburseImpl = async () => { throw new TypeError('fetch aborted'); };
    await waitFor(() => screen.getAllByText('Disburse').length > 0);
    await act(async () => { fireEvent.click(screen.getAllByText('Disburse')[0]); });

    await waitFor(() => expect(toast.stop).toHaveBeenCalled());
    expect(stopTexts()[0]).toMatch(/may have been disbursed/i);
  });
});

describe('dead payout helper removal', () => {
  it('financeApi no longer exposes the never-called payOut money endpoint', () => {
    expect(financeApi.payOut).toBeUndefined();
  });
});

import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render as rtlRender, screen, waitFor, fireEvent, act, cleanup } from '@testing-library/react';
import { createElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// ─────────────────────────────────────────────────────────────────────────────
// EWA unresolved-outcome idempotency lifecycle (PR #115 reviewer finding
// issuecomment-6086381101).
//
// An UNKNOWN withdrawal outcome (no HTTP answer) may already have committed.
// Its idempotency key is the ONLY thing that makes a later retry safe: the
// backend replays the committed withdrawal for the same key and never pays
// twice. Therefore the identity must survive
//   - modal close / reopen,
//   - component unmount (and, via localStorage, a full page reload),
//   - switching to another employee (per-employee scoping),
// and it must be impossible to silently bypass it by changing the amount.
// It is retired ONLY by an authoritative resolution: server 2xx
// commit/replay, a definitive refusal (proves nothing committed), or an
// explicit operator discard. A post-success eligibility/history refresh
// failure must never misreport a confirmed payout.
// ─────────────────────────────────────────────────────────────────────────────

const apiState = {
  withdrawImpl: null, withdrawCalls: [], historyFailAfter: Infinity, historyCalls: 0,
};

const serverSuccess = { success: true, result: {
  // Real backend envelope (route wraps the service result): the service
  // result itself carries success:true and the authoritative amounts.
  success: true, replayed: false, grossAmount: 25.5, fee: 0.255, netToEmployee: 25.245,
  remainingWithdrawable: 74.5,
}};

// These tests are about paying out, so the server says it runs both.
vi.mock('@/lib/moneyActions', () => ({ useMoneyActions: () => ({ payrollDisburse: true, earlyWageWithdraw: true }) }));

vi.mock('@/hooks/usePermission', () => ({
  usePermission: () => ({ hasPermission: () => true, status: 'resolved', isOwner: true }),
}));

// The real shapes of the server's answers (routes/businessOSRoutes.js).
vi.mock('@/lib/marketplaceApi', () => ({
  payrollApi: {
    summary: vi.fn(async () => ({ success: true, summary: { period: '2026-11', totalEmployees: 0, totalGross: 0, totalNet: 0, totalEwa: 0, totalOvertime: 0, pending: 0, processed: 0, failed: 0 } })),
    list: vi.fn(async () => ({ success: true, records: [] })),
  },
  ewaApi: {
    summary: vi.fn(async () => ({ success: true, summary: {
      totalEmployees: 1, totalAccrued: 200, totalWithdrawn: 20, totalOutstanding: 180,
      employees: [{ id: 'emp-1', username: 'ama.mensah', accrued: 200, withdrawn: 20, available: 40 }],
    } })),
    eligibility: vi.fn(async () => ({ success: true, eligibility: {
      eligible: true, accruedWages: 200, alreadyWithdrawn: 20, maxWithdrawable: 60, remainingWithdrawable: 100, limitPercent: 30,
    } })),
    history: vi.fn(async () => {
      apiState.historyCalls += 1;
      if (apiState.historyCalls > apiState.historyFailAfter) {
        throw Object.assign(new Error('history refresh failed'), { statusCode: 500 });
      }
      return { success: true, history: [] };
    }),
    withdraw: vi.fn((payload) => {
      apiState.withdrawCalls.push(payload);
      return apiState.withdrawImpl(payload, apiState.withdrawCalls.length);
    }),
  },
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
import Payroll from '@/pages/employees/Payroll';
import { CediRateProvider } from '@/lib/CediRate';
import {
  saveUnresolvedWithdrawIntent,
  loadUnresolvedWithdrawIntent,
} from '@/lib/ewaWithdraw';

// The page reads through react-query and its head needs a router, so every
// render gets a fresh client and a router. The kit itself is the real one;
// only the dialog is a plain element (no exit animation to wait for).
const render = (ui) => rtlRender(createElement(
  QueryClientProvider, { client: new QueryClient({ defaultOptions: { queries: { retry: false } } }) },
  // 10 cedis a USDC: the operator types cedis, the server is sent the exact USDC.
  createElement(MemoryRouter, null, createElement(CediRateProvider, { rate: 10 }, ui)),
));

async function openWithdrawForm() {
  fireEvent.click(screen.getByText('EWA Management'));
  await waitFor(() => screen.getByText('Manage EWA'));
  await act(async () => { fireEvent.click(screen.getByText('Manage EWA')); });
  await waitFor(() => screen.getByTestId('withdraw-amount-input'));
}

async function submitAmount(value) {
  await act(async () => {
    fireEvent.change(screen.getByTestId('withdraw-amount-input'), { target: { value } });
  });
  await act(async () => {
    fireEvent.click(screen.getByText('Disburse Early Wage Advance'));
  });
}

async function closeAndReopen() {
  await act(async () => { fireEvent.click(screen.getByText('dialog-close')); });
  await act(async () => { fireEvent.click(screen.getByText('Manage EWA')); });
  await waitFor(() => screen.getByTestId('withdraw-amount-input'));
}

afterEach(() => {
  // Unmount every rendered tree: pending async flows from a previous test
  // must never leak toasts or requests into the next one.
  cleanup();
});

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  apiState.withdrawCalls = [];
  apiState.withdrawImpl = null;
  apiState.historyCalls = 0;
  apiState.historyFailAfter = Infinity;
});

describe('unknown withdrawal outcome — identity survives close/reopen', () => {
  it('close → reopen the same employee → retry sends the IDENTICAL idempotency key', async () => {
    apiState.withdrawImpl = async () => { throw new TypeError('fetch aborted'); };
    render(createElement(Payroll));
    await openWithdrawForm();
    await submitAmount('255.00');
    await waitFor(() => expect(apiState.withdrawCalls).toHaveLength(1));
    const firstKey = apiState.withdrawCalls[0].idempotencyKey;

    await closeAndReopen();

    // The recovery is EXPLICIT: banner + prefilled amount
    expect(screen.getByTestId('unresolved-withdrawal-banner')).toBeTruthy();
    expect(screen.getByTestId('withdraw-amount-input').value).toBe('255.00');

    // Retry (via the banner's explicit retry action) — same identity
    await act(async () => { fireEvent.click(screen.getByText('Retry same request')); });
    await waitFor(() => expect(apiState.withdrawCalls).toHaveLength(2));
    expect(apiState.withdrawCalls[1].idempotencyKey).toBe(firstKey);
    expect(apiState.withdrawCalls[1].amount).toBe('25.5');
  });

  it('the unresolved identity is NOT erased by closing without any action', async () => {
    apiState.withdrawImpl = async () => { throw new TypeError('fetch aborted'); };
    render(createElement(Payroll));
    await openWithdrawForm();
    await submitAmount('255.00');
    const firstKey = apiState.withdrawCalls[0].idempotencyKey;

    await closeAndReopen();
    // close AGAIN without retrying or discarding — still recoverable
    await closeAndReopen();
    expect(loadUnresolvedWithdrawIntent('emp-1').key).toBe(firstKey);
    expect(screen.getByTestId('unresolved-withdrawal-banner')).toBeTruthy();
  });
});

describe('unknown withdrawal outcome — identity survives a reload boundary', () => {
  it('recovers the identity persisted by a previous session (fresh component, seeded store)', async () => {
    // Simulate a page reload: nothing in memory, only the durable record.
    saveUnresolvedWithdrawIntent({
      employeeId: 'emp-1', key: 'key-from-previous-session',
      amount: '25.50', fingerprint: 'emp:emp-1::amt:25.50',
    });
    render(createElement(Payroll));
    await openWithdrawForm();
    expect(screen.getByTestId('unresolved-withdrawal-banner')).toBeTruthy();
    expect(screen.getByTestId('withdraw-amount-input').value).toBe('255.00');

    apiState.withdrawImpl = async () => serverSuccess;
    await submitAmount('255.00');
    await waitFor(() => expect(apiState.withdrawCalls).toHaveLength(1));
    expect(apiState.withdrawCalls[0].idempotencyKey).toBe('key-from-previous-session');
  });

  it('survives a full component unmount + remount with the identical key', async () => {
    apiState.withdrawImpl = async () => { throw new TypeError('fetch aborted'); };
    const first = render(createElement(Payroll));
    await openWithdrawForm();
    await submitAmount('255.00');
    const firstKey = apiState.withdrawCalls[0].idempotencyKey;
    first.unmount();

    // Remount = fresh component tree; the durable store is the only survivor.
    render(createElement(Payroll));
    await openWithdrawForm();
    expect(screen.getByTestId('unresolved-withdrawal-banner')).toBeTruthy();
    expect(screen.getByTestId('withdraw-amount-input').value).toBe('255.00');

    apiState.withdrawImpl = async () => serverSuccess;
    await submitAmount('255.00');
    await waitFor(() => expect(apiState.withdrawCalls).toHaveLength(2));
    expect(apiState.withdrawCalls[1].idempotencyKey).toBe(firstKey);
  });
});

describe('a rate that moves never changes a kept request', () => {
  const at = (rate) => rtlRender(createElement(
    QueryClientProvider, { client: new QueryClient({ defaultOptions: { queries: { retry: false } } }) },
    createElement(MemoryRouter, null, createElement(CediRateProvider, { rate }, createElement(Payroll))),
  ));

  it.each([[13], [null]])('retried at %s cedis a USDC: the same key and the same exact amount, shown in the cedis typed', async (rate) => {
    apiState.withdrawImpl = async () => { throw new TypeError('fetch aborted'); };
    const first = render(createElement(Payroll));
    await openWithdrawForm();
    await submitAmount('255.00');
    first.unmount();

    at(rate);
    await openWithdrawForm();
    const banner = screen.getByTestId('unresolved-withdrawal-banner');
    expect(banner.textContent).toContain('GH₵ 255.00');
    expect(banner.textContent).not.toMatch(/USDC|≈|25\.5/);
    await act(async () => { fireEvent.click(screen.getByText('Retry same request')); });
    await waitFor(() => expect(apiState.withdrawCalls).toHaveLength(2));
    expect(apiState.withdrawCalls[1]).toEqual(apiState.withdrawCalls[0]);
  });

  it('with no rate a new withdrawal cannot be typed or sent', async () => {
    at(null);
    await openWithdrawForm();
    expect(screen.getByTestId('withdraw-amount-input').disabled).toBe(true);
    await submitAmount('255.00');
    expect(apiState.withdrawCalls).toHaveLength(0);
  });
});

describe('unresolved intent cannot be silently bypassed', () => {
  it('a DIFFERENT amount is refused — no request sent, no second key minted, identity intact', async () => {
    apiState.withdrawImpl = async () => { throw new TypeError('fetch aborted'); };
    render(createElement(Payroll));
    await openWithdrawForm();
    await submitAmount('255.00');
    const firstKey = apiState.withdrawCalls[0].idempotencyKey;

    await closeAndReopen();
    await submitAmount('400'); // a changed amount must not bypass the unknown request

    await waitFor(() => expect(toast.stop).toHaveBeenCalled());
    expect(toast.stop.mock.calls.at(-1)[0]).toMatch(/still unresolved/);
    // No new request was sent and no fresh key was minted
    expect(apiState.withdrawCalls).toHaveLength(1);
    expect(loadUnresolvedWithdrawIntent('emp-1').key).toBe(firstKey);
  });

  it('NO operator acknowledgment retires the identity — retry or manual reconciliation only', async () => {
    apiState.withdrawImpl = async () => { throw new TypeError('fetch aborted'); };
    render(createElement(Payroll));
    await openWithdrawForm();
    await submitAmount('255.00');
    const firstKey = apiState.withdrawCalls[0].idempotencyKey;

    await closeAndReopen();
    expect(screen.getByTestId('unresolved-withdrawal-banner')).toBeTruthy();
    // There is no discard/acknowledge action at all — the only offered
    // recovery is retrying the preserved request.
    expect(screen.queryByText('Discard unresolved request')).toBeNull();
    expect(screen.getByText('Retry same request')).toBeTruthy();
    // The banner directs unresolved operators to manual reconciliation.
    expect(screen.getByTestId('unresolved-withdrawal-banner').textContent).toMatch(/reconciliation|support/i);
    // The identity is untouched.
    expect(loadUnresolvedWithdrawIntent('emp-1').key).toBe(firstKey);

    // A changed amount is still refused — no fresh key, nothing sent.
    await submitAmount('400');
    await waitFor(() => expect(toast.stop.mock.calls.at(-1)[0]).toMatch(/still unresolved/));
    expect(apiState.withdrawCalls).toHaveLength(1);
    expect(loadUnresolvedWithdrawIntent('emp-1').key).toBe(firstKey);
  });
});

describe('fresh key only after authoritative resolution', () => {
  it('unknown → preserved retry → server replay/success resolves it; only THEN a fresh key', async () => {
    let attempt = 0;
    apiState.withdrawImpl = async () => {
      attempt += 1;
      if (attempt === 1) throw new TypeError('fetch aborted');
      return serverSuccess;
    };
    render(createElement(Payroll));
    await openWithdrawForm();
    await submitAmount('255.00');
    const firstKey = apiState.withdrawCalls[0].idempotencyKey;

    await closeAndReopen();
    await act(async () => { fireEvent.click(screen.getByText('Retry same request')); });
    await waitFor(() => expect(apiState.withdrawCalls).toHaveLength(2));
    expect(apiState.withdrawCalls[1].idempotencyKey).toBe(firstKey);

    // Authoritative resolution: durable record gone, no banner
    expect(loadUnresolvedWithdrawIntent('emp-1')).toBeNull();
    await waitFor(() => expect(screen.queryByTestId('unresolved-withdrawal-banner')).toBeNull());

    // A genuinely new withdrawal of the same amount now mints a FRESH key
    await submitAmount('255.00');
    await waitFor(() => expect(apiState.withdrawCalls).toHaveLength(3));
    expect(apiState.withdrawCalls[2].idempotencyKey).not.toBe(firstKey);
  });
});

describe('post-success refresh failures never misreport the confirmed withdrawal', () => {
  it('withdrawal succeeds, history refresh fails → neutral honest message, no unknown/refusal claim', async () => {
    // history call 1 = modal open (ok); call 2 = post-success refresh (fails)
    apiState.historyFailAfter = 1;
    apiState.withdrawImpl = async () => serverSuccess;
    render(createElement(Payroll));
    await openWithdrawForm();
    await submitAmount('255.00');

    await waitFor(() => expect(toast.neutral).toHaveBeenCalled());
    const neutralTitle = toast.neutral.mock.calls[0][0];
    expect(neutralTitle).toMatch(/confirmed by the server/i);
    // The payout was NEVER re-reported as unknown or refused
    const allStop = toast.stop.mock.calls.map(c => String(c[0])).join(' ');
    expect(allStop).not.toMatch(/may have gone through/i);
    expect(allStop).not.toMatch(/refused/i);
    // The intent is fully settled despite the refresh failure
    expect(loadUnresolvedWithdrawIntent('emp-1')).toBeNull();
  });
});

describe('ambiguous 5xx outcomes are UNRESOLVED — never treated as definitive refusals', () => {
  it.each([500, 502, 503, 504])('HTTP %i keeps the identity and never mints a fresh key', async (status) => {
    apiState.withdrawImpl = async () => {
      throw Object.assign(new Error(`gateway error ${status}`), { statusCode: status });
    };
    render(createElement(Payroll));
    await openWithdrawForm();
    await submitAmount('255.00');
    const firstKey = apiState.withdrawCalls[0].idempotencyKey;

    // Reported as may-have-committed, never as a refusal.
    await waitFor(() => expect(toast.stop).toHaveBeenCalled());
    expect(toast.stop.mock.calls.at(-1)[0]).toMatch(/may have gone through/i);
    expect(toast.stop.mock.calls.map(c => String(c[0])).join(' ')).not.toMatch(/refused/i);

    // The durable identity is PRESERVED (not cleared like a 4xx proof).
    expect(loadUnresolvedWithdrawIntent('emp-1').key).toBe(firstKey);

    // Reopen → banner → the same key is reused on retry.
    await closeAndReopen();
    expect(screen.getByTestId('unresolved-withdrawal-banner')).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByText('Retry same request')); });
    await waitFor(() => expect(apiState.withdrawCalls).toHaveLength(2));
    expect(apiState.withdrawCalls[1].idempotencyKey).toBe(firstKey);
  });
});

describe('fail closed when the identity cannot be durably persisted and verified', () => {
  it('a storage write failure blocks the withdrawal BEFORE any request is sent', async () => {
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    apiState.withdrawImpl = async () => serverSuccess; // would succeed — must never be called
    render(createElement(Payroll));
    await openWithdrawForm();
    await submitAmount('255.00');

    await waitFor(() => expect(toast.stop).toHaveBeenCalled());
    expect(toast.stop.mock.calls.at(-1)[0]).toMatch(/blocked.*identity could not be saved/i);
    // NOTHING was sent — there is no request without a recoverable identity.
    expect(apiState.withdrawCalls).toHaveLength(0);
    setItemSpy.mockRestore();
  });

  it('a record that cannot be read back verified also blocks the send', async () => {
    // The write "succeeds" but verification cannot read a matching record
    // back — the identity is not provably recoverable, so fail closed.
    const getItemSpy = vi.spyOn(Storage.prototype, 'getItem').mockReturnValue('corrupt-not-json');
    apiState.withdrawImpl = async () => serverSuccess;
    render(createElement(Payroll));
    await openWithdrawForm();
    await submitAmount('255.00');

    await waitFor(() => expect(toast.stop).toHaveBeenCalled());
    expect(toast.stop.mock.calls.at(-1)[0]).toMatch(/blocked.*identity could not be saved/i);
    expect(apiState.withdrawCalls).toHaveLength(0);
    getItemSpy.mockRestore();
  });
});

describe('the amount is typed in cedis and sent as an exact string', () => {
  it('is a decimal text input for cedis and pesewas, converted once without a float', async () => {
    render(createElement(Payroll));
    await openWithdrawForm();
    const input = screen.getByTestId('withdraw-amount-input');
    // Not a native number input: the typed text is kept as it is.
    expect(input.getAttribute('type')).toBe('text');
    expect(input.getAttribute('inputmode')).toBe('decimal');
    expect(input.getAttribute('step')).toBeNull();
    // Plain decimal cedis, at most two decimals.
    expect(input.getAttribute('pattern')).toBe('\\d+(\\.\\d{1,2})?');
    await act(async () => {
      fireEvent.change(input, { target: { value: '255.05' } });
    });
    expect(input.value).toBe('255.05');
    apiState.withdrawImpl = async () => serverSuccess;
    await act(async () => {
      fireEvent.click(screen.getByText('Disburse Early Wage Advance'));
    });
    await waitFor(() => expect(apiState.withdrawCalls).toHaveLength(1));
    expect(apiState.withdrawCalls[0].amount).toBe('25.505');
  });
});

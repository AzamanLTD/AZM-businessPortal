/**
 * Payroll: what each person is owed for a month, and early wage access.
 *
 * Built on what the server really does:
 *   - "Process payroll" works out a record for every active person for the
 *     month. A record starts PENDING (nothing paid); disbursing it pays the
 *     person from the owner's balance and makes it PROCESSED. FAILED and
 *     PARTIAL are states the server can set; they cannot be disbursed here.
 *   - Everything on this page is USDC.
 *   - Early wage access (EWA) lets a person take up to 30% of their accrued
 *     wages early; the server holds the cap, the 1% fee and the idempotency.
 */
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowUpCircle, Banknote, CheckCircle2, Clock, ShieldAlert, TrendingUp, Users, Wallet, Zap } from '@/components/icons';

import { payrollApi, ewaApi } from '@/lib/marketplaceApi';
import {
  Avatar, Button, Card, CardBody, Dialog, Empty, Failed, Input, PageHead, Progress, Select, Skel, StatCard, Tabs, Tag,
} from '@/components/instrument';
import { toast } from '@/lib/toast';
import { dateOnly, dateTime, failure, num, personName, said, useRights, usdc as usdcAt } from '@/lib/peopleKit';
import { useCediRate } from '@/lib/CediRate';
import { CEDI_ENTRY_CLOSED, cediInput, fmtGhs, isCediInput } from '@/lib/cedi';
import {
  withdrawAmountFromCedis,
  exceedsCapHint,
  resolveWithdrawIntentKey,
  withdrawIntentFingerprint,
  describeWithdrawResult,
  isUnknownOutcome,
  loadUnresolvedWithdrawIntent,
  clearUnresolvedWithdrawIntent,
  ensureDurableWithdrawIntent,
  isDefinitiveEwaRefusal,
  isAuthoritativeWithdrawSuccess,
} from '@/lib/ewaWithdraw';
import { useMoneyActions } from '@/lib/moneyActions';

// PayrollStatus in the schema: PENDING, PROCESSED, FAILED, PARTIAL.
const STATUS = {
  PENDING: { tone: 'hold', label: 'Pending' },
  PROCESSED: { tone: 'go', label: 'Paid' },
  FAILED: { tone: 'stop', label: 'Failed' },
  PARTIAL: { tone: 'hold', label: 'Partial' },
};

/** The last twelve months, this one first: `{ value: '2026-11', label: 'November 2026' }`. */
function lastTwelveMonths(now = new Date()) {
  return Array.from({ length: 12 }, (_, back) => {
    const d = new Date(now.getFullYear(), now.getMonth() - back, 1);
    return {
      value: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`,
      label: d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }),
    };
  });
}

const roleWords = (role) => (role ? String(role).charAt(0) + String(role).slice(1).toLowerCase() : 'Staff');
// The money taken off, as a negative figure: null when the server sent none of the three parts.
export const deductionsOf = (r) => {
  const parts = [num(r.deductionAmount), num(r.taxAmount), num(r.ewaDeduction)];
  return parts.every((p) => p === null) ? null : -parts.reduce((s, p) => s + (p ?? 0), 0);
};
/**
 * One figure of a payroll row ('gross', 'net', 'base', 'overtime', 'takenEarly').
 * Pay agreed in cedis comes exact in `pay`; a dash there is a figure nobody
 * knows. An older row has only `older`, in USDC, shown as about so many cedis.
 */
export const payFigure = (pay, key, older, rate) => (pay && !pay.approximate ? fmtGhs(pay[key]) : usdcAt(older, rate));
const inCedis = (record) => Boolean(record?.pay) && !record.pay.approximate;
const PAY_TYPE_WORDS = { HOURLY: 'Hourly', SALARY: 'Salary' };

// The large figure in a dialog: the same face as the words, figures of equal width.
const bigFigure = { fontSize: 30, fontWeight: 600, lineHeight: 1.15, letterSpacing: '-0.02em', color: 'var(--text)' };

function StatusTag({ status }) {
  const s = STATUS[status] || { tone: 'neutral', label: status || 'Unknown' };
  return <Tag tone={s.tone}>{s.label}</Tag>;
}

export default function Payroll() {
  const queryClient = useQueryClient();
  // Pay is kept in USDC by the server; it is shown in cedis at the current rate.
  const { rate } = useCediRate();
  const usdc = (v) => usdcAt(v, rate);
  const { can, unresolved } = useRights();
  const canView = can('payroll.view');
  const canProcess = can('payroll.process');
  // Paying out needs the right and a server that runs it now.
  const { payrollDisburse, earlyWageWithdraw } = useMoneyActions();
  const canDisburse = can('payroll.disburse') && payrollDisburse === true;
  const canEwa = can('ewa.manage');
  const canPayEarly = canEwa && earlyWageWithdraw === true;

  const periods = useMemo(() => lastTwelveMonths(), []);
  const [period, setPeriod] = useState(periods[0].value);
  const periodLabel = periods.find((p) => p.value === period)?.label || period;
  const [tab, setTab] = useState('payroll'); // 'payroll' | 'ewa'

  const [disbursingAll, setDisbursingAll] = useState(false);
  const [disbursingId, setDisbursingId] = useState(null);
  const [lastRun, setLastRun] = useState(null); // what the last "Process payroll" said, per reason

  const [selectedRecord, setSelectedRecord] = useState(null);

  // EWA modal
  const [selectedEmployee, setSelectedEmployee] = useState(null);
  const [isEwaModalOpen, setIsEwaModalOpen] = useState(false);
  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [processingWithdrawal, setProcessingWithdrawal] = useState(false);
  // One idempotency identity per withdrawal INTENT (backend contract:
  // POST /api/business-os/ewa/withdraw dedupes on idempotencyKey and
  // replays the committed withdrawal for a safe retry). Kept across
  // attempts until the intent is settled, abandoned, or economically
  // changed — so a retry after a timeout can never mint a second payout.
  const [withdrawIntent, setWithdrawIntent] = useState(null);

  // ── What the server holds ────────────────────────────────────────────────
  const payrollOn = canView && !unresolved && tab === 'payroll';
  const summaryQuery = useQuery({
    queryKey: ['payroll', 'summary', period],
    queryFn: async () => (await payrollApi.summary(period))?.summary ?? null,
    enabled: payrollOn,
  });
  const recordsQuery = useQuery({
    queryKey: ['payroll', 'records', period],
    queryFn: async () => (await payrollApi.list({ period }))?.records ?? [],
    enabled: payrollOn,
  });
  const summary = summaryQuery.data;
  const records = recordsQuery.data || [];

  const ewaOn = canEwa && !unresolved && tab === 'ewa';
  const ewaSummaryQuery = useQuery({
    queryKey: ['payroll-ewa', 'summary'],
    queryFn: async () => (await ewaApi.summary())?.summary ?? null,
    enabled: ewaOn,
  });
  const ewaSummary = ewaSummaryQuery.data;
  const registry = ewaSummary?.employees || [];

  const eligibilityQuery = useQuery({
    queryKey: ['payroll-ewa', 'eligibility', selectedEmployee?.id],
    queryFn: async () => (await ewaApi.eligibility(selectedEmployee.id))?.eligibility ?? null,
    enabled: isEwaModalOpen && !!selectedEmployee,
  });
  const historyQuery = useQuery({
    queryKey: ['payroll-ewa', 'history', selectedEmployee?.id],
    queryFn: async () => (await ewaApi.history(selectedEmployee.id))?.history ?? [],
    enabled: isEwaModalOpen && !!selectedEmployee,
  });
  const eligibility = eligibilityQuery.data;
  const history = historyQuery.data || [];

  const refreshPayroll = () => queryClient.invalidateQueries({ queryKey: ['payroll'] });

  // ── Process payroll ──────────────────────────────────────────────────────
  // The server answers 200 even when an entry failed: the truth is per person.
  const processMutation = useMutation({
    mutationFn: () => payrollApi.process({ period }),
    onSuccess: (res) => {
      const results = Array.isArray(res?.results) ? res.results : [];
      const done = results.filter((r) => r.status === 'success');
      const errors = results.filter((r) => r.status !== 'success');
      const byReason = new Map();
      errors.forEach((e) => byReason.set(e.error || 'Not worked out', (byReason.get(e.error || 'Not worked out') || 0) + 1));
      const reasons = [...byReason].map(([reason, count]) => ({ reason, count }));
      setLastRun({ period: periodLabel, done: done.length, total: results.length, reasons });
      if (results.length === 0) {
        toast.neutral('There is no one to run payroll for', { description: 'Only active people and people on leave are included.' });
      } else if (errors.length === 0) {
        toast.go(`Payroll for ${periodLabel} is worked out for ${done.length} ${done.length === 1 ? 'person' : 'people'}`, {
          description: 'Nothing has been paid yet. Disburse each record to pay it.',
        });
      } else {
        toast.stop(`${done.length} of ${results.length} worked out — ${errors.length} not`, {
          description: reasons.slice(0, 3).map((r) => `${r.reason}${r.count > 1 ? ` (${r.count})` : ''}`).join(' · '),
        });
      }
      refreshPayroll();
    },
    onError: (err) => toast.stop(said(err, 'Payroll could not be processed'), { description: 'Nothing was changed.' }),
  });

  // ── Disburse ─────────────────────────────────────────────────────────────
  const handleDisburseSingle = async (payrollId) => {
    if (!canDisburse) { toast.stop('You do not have permission to disburse payments'); return; }
    setDisbursingId(payrollId);
    try {
      await payrollApi.disburse({ payrollId });
      // Success is only claimed on the server's 2xx: the backend settles the
      // payroll and its transaction result is the authoritative answer.
      toast.go('Payroll disbursed per the server');
      refreshPayroll();
    } catch (err) {
      if (isUnknownOutcome(err)) {
        // No HTTP answer: the outcome is unknown, and calling it a failure
        // invites a blind retry. The backend's atomic claim ("already
        // disbursed or not pending") makes a retry safe, but the operator
        // should still verify status first.
        toast.stop('Connection lost — this payroll may have been disbursed', {
          description: 'Check the payroll status before retrying. The server refuses to settle an already-disbursed payroll twice.',
        });
      } else {
        // Definitive server refusal: surface the server's own message
        // (already disbursed, external-preference unsupported, snapshot
        // stale, 403 …) instead of a blanket "Disbursement failed".
        toast.stop(said(err, 'Disbursement refused by the server'));
      }
    } finally {
      setDisbursingId(null);
    }
  };

  const pendingRecords = records.filter((r) => r.status === 'PENDING');

  const handleDisburseAll = async () => {
    if (!canDisburse) { toast.stop('You do not have permission to disburse payments'); return; }
    if (pendingRecords.length === 0) { toast.stop('No payroll records are pending disbursement'); return; }

    setDisbursingAll(true);
    try {
      // Promise.all would abort at the first rejection and report committed
      // disbursements as failures. allSettled reports the exact
      // settled/refused/unknown split from the server's answers.
      const settled = await Promise.allSettled(pendingRecords.map((r) => payrollApi.disburse({ payrollId: r.id })));
      const ok = settled.filter((x) => x.status === 'fulfilled').length;
      const rejected = settled.filter((x) => x.status === 'rejected');
      const definitive = rejected.filter((x) => !isUnknownOutcome(x.reason));
      const unknown = rejected.length - definitive.length;

      if (rejected.length === 0) {
        toast.go(`All ${ok} pending payroll payments disbursed per the server`);
      } else if (unknown === 0) {
        const first = definitive[0]?.reason?.message || 'refused by the server';
        toast.stop(`${ok} of ${pendingRecords.length} payroll payments disbursed — ${definitive.length} refused`, {
          description: `Server: ${first}`,
        });
      } else {
        toast.stop(`${ok} of ${pendingRecords.length} payroll payments confirmed — ${unknown} with unknown outcome`, {
          description: 'Some requests got no server answer and may have gone through. Check payroll statuses before retrying; the server refuses to settle an already-disbursed payroll twice.',
        });
      }
      refreshPayroll();
    } catch (err) {
      // allSettled never rejects — defensive only.
      toast.stop(said(err, 'Failed to disburse payroll payments'));
    } finally {
      setDisbursingAll(false);
    }
  };

  // ── EWA ──────────────────────────────────────────────────────────────────
  // The cedis of a kept request: as typed, or (one saved before cedis were kept) its value at the rate.
  const cedisOf = (intent) => intent.cedis ?? cediInput(intent.amount, rate);
  const intentText = (intent) => (intent.cedis ? fmtGhs(intent.cedis) : usdc(intent.amount));

  const handleSelectEmployeeEwa = (emp) => {
    setSelectedEmployee(emp);
    // Recover any unresolved withdrawal identity for THIS employee first: a
    // request that got no server answer may have committed, and its key is
    // the only thing that makes a later retry safe. The recovery is made
    // explicit (banner + prefilled retry below) — never silent.
    const stored = loadUnresolvedWithdrawIntent(emp.id);
    setWithdrawIntent(stored
      ? { ...stored, unresolved: true }
      : null);
    setWithdrawAmount(stored ? cedisOf(stored) : '');
    setIsEwaModalOpen(true);
  };

  const closeEwa = () => {
    setIsEwaModalOpen(false);
    setSelectedEmployee(null);
    // The in-memory intent copy can go. An UNRESOLVED intent (no server
    // answer) is NOT abandoned here: its identity lives in the durable store
    // and is explicitly recovered — banner + prefilled retry — when this
    // employee's EWA portal is reopened, so closing the modal never silently
    // erases a request that may have committed.
    setWithdrawIntent(null);
  };

  // Submit EWA withdrawal request.
  // Financial-action integrity (backend /api/business-os/ewa/withdraw):
  //  - the operator types cedis; they are converted once at the server's rate
  //    into an EXACT decimal string (withdrawAmountFromCedis), never a JS
  //    float, and a retry sends that same string again, never a new conversion;
  //  - the request carries an intent-scoped idempotencyKey: a retry of the
  //    same intent reuses it (the backend replays the committed withdrawal
  //    and moves no money), while any economic change mints a new key;
  //  - success is reported from the SERVER's computed truth (gross, fee,
  //    net, replayed) — never from the typed amount or optimistic state;
  //  - a definitive server refusal surfaces the server's own message; an
  //    UNKNOWN outcome (no HTTP answer) is never called a failure, and the
  //    intent key is kept so the retry cannot double-pay.
  const handleWithdrawEwaSubmit = async (e) => {
    e?.preventDefault?.();
    if (!canPayEarly) {
      toast.stop(canEwa ? 'Paying wages early from here is not open yet' : 'You do not have permission to manage early wage access');
      return;
    }
    const typed = withdrawAmount.trim();
    const retry = e?.type === 'click'; // "Retry same request"; the form sends a submit event
    if (!retry && (!isCediInput(typed) || Number(typed) <= 0)) {
      toast.stop('Enter an amount in cedis, like 25 or 25.50');
      return;
    }

    // The durable unresolved record is authoritative. While a withdrawal
    // for THIS employee is unresolved, a DIFFERENT amount must not be
    // submitted: that would silently abandon an in-flight identity which
    // may have committed, and minting a fresh key in its place is exactly
    // the second-payout risk. Recovery of the unresolved request is
    // explicit (retry it, or discard it with a clear warning) — never a
    // silent bypass via a changed amount.
    const storedUnresolved = loadUnresolvedWithdrawIntent(selectedEmployee.id) || (withdrawIntent?.unresolved ? withdrawIntent : null);
    const same = storedUnresolved && (retry || Number(typed) === Number(cedisOf(storedUnresolved) || NaN));
    if (storedUnresolved && !same) {
      toast.stop(`An earlier withdrawal of ${intentText(storedUnresolved)} is still unresolved`, {
        description: 'That request may have gone through — retry the same amount (its original request ID is preserved and the backend cannot pay twice). A different amount cannot be submitted until the earlier request is authoritatively resolved; if the retry cannot complete, check this employee\'s EWA history and contact support for reconciliation.',
      });
      return;
    }

    // The kept request goes again with its own exact amount; a new one is
    // converted here, once. No rate, no request.
    if (!storedUnresolved && rate === null) {
      toast.stop('The cedi rate is not available, so nothing was sent. Try again later.');
      return;
    }
    const amount = storedUnresolved ? storedUnresolved.amount : withdrawAmountFromCedis(typed, rate, eligibility?.remainingWithdrawable);
    if (!amount) {
      toast.stop('Enter an amount in cedis, like 25 or 25.50');
      return;
    }
    const cedis = storedUnresolved ? storedUnresolved.cedis : typed;
    const intentInput = { employeeId: selectedEmployee.id, amount };
    const fingerprint = withdrawIntentFingerprint(intentInput);

    // Same intent → reuse the identity (state copy, or the durable record
    // after a reopen/reload). A retry must reach the server's replay path.
    let key = storedUnresolved?.key || resolveWithdrawIntentKey(withdrawIntent, intentInput);
    if (!key) {
      // A genuinely new economic intent: cap-check it (advisory only; the
      // server re-validates with exact-decimal math) and mint a fresh key.
      if (exceedsCapHint(amount, eligibility?.remainingWithdrawable)) {
        toast.stop(`Amount exceeds what ${personName(selectedEmployee)} can take now: ${usdc(eligibility.remainingWithdrawable)}`);
        return;
      }
      key = (typeof crypto !== 'undefined' && crypto.randomUUID)
        ? crypto.randomUUID()
        : `ewa_${Date.now()}_${Math.random().toString(36).slice(2)}`;
      setWithdrawIntent({ key, fingerprint });
    }
    // FAIL CLOSED: no withdrawal leaves the browser without an identity that
    // is durably saved AND verified to read back. An unverifiable attempt
    // cannot be made safe to retry, so it is not sent at all.
    if (!ensureDurableWithdrawIntent({ employeeId: selectedEmployee.id, key, amount, fingerprint, cedis })) {
      toast.stop('Withdrawal blocked — the request identity could not be saved on this device', {
        description: 'An early wage withdrawal must keep a durable request ID so a retry can never pay twice. Resolve the browser storage issue (or try another device) and try again. If an earlier request may already have gone through, check the EWA history before proceeding.',
      });
      return;
    }

    setProcessingWithdrawal(true);
    let res;
    try {
      res = await ewaApi.withdraw({ ...intentInput, idempotencyKey: key });
    } catch (err) {
      if (isDefinitiveEwaRefusal(err)) {
        // The ONLY authoritative proof of a pre-commit refusal: HTTP 400 with
        // a message from the backend's documented refusal catalog (every
        // catalog entry throws inside the rolled-back Serializable
        // transaction). The durable record goes; the in-session key is kept
        // so an identical retry still reuses it.
        clearUnresolvedWithdrawIntent(selectedEmployee.id);
        toast.stop(said(err, 'Withdrawal refused by the server'));
      } else {
        // UNRESOLVED — everything else keeps the identity: missing answers,
        // 408/409, the idempotency conflict (reconciliation state), ANY
        // non-catalog status or message (401/403/404/5xx, gateway errors,
        // unexpected 400s), and malformed 2xx envelopes. The intent's
        // identity is kept in state AND the durable store, so closing the
        // modal or reloading cannot silently erase it and a later retry
        // reuses the same key (backend replays, cannot pay twice).
        setWithdrawIntent((prev) => (prev && prev.key === key)
          ? { ...prev, unresolved: true, amount, cedis }
          : { key, fingerprint, amount, cedis, unresolved: true });
        toast.stop('Connection lost — this withdrawal may have gone through', {
          description: 'The original request ID is preserved. Reopen this employee to retry the same request — the backend replays the committed withdrawal and cannot pay twice. If the retry cannot reach the server, check the EWA history and contact support for reconciliation.',
        });
      }
      setProcessingWithdrawal(false);
      return;
    }

    // A 2xx alone is NOT proof of the outcome: the envelope must carry the
    // authoritative financial result (success flags, finite economically
    // consistent gross/fee/net). A malformed 2xx is UNRESOLVED — the durable
    // identity is kept and the operator is directed to reconciliation.
    if (!isAuthoritativeWithdrawSuccess(res)) {
      setWithdrawIntent((prev) => (prev && prev.key === key)
        ? { ...prev, unresolved: true, amount, cedis }
        : { key, fingerprint, amount, cedis, unresolved: true });
      toast.stop('Withdrawal outcome could not be confirmed — the server response was malformed', {
        description: 'The original request ID is preserved. Reopen this employee to retry the same request — the backend replays the committed withdrawal and cannot pay twice. If the retry cannot reach the server, check the EWA history and contact support for reconciliation.',
      });
      setProcessingWithdrawal(false);
      return;
    }

    // Validated authoritative success (or replay): the intent is settled.
    // Durable record removed — a genuinely new withdrawal mints a fresh
    // identity.
    clearUnresolvedWithdrawIntent(selectedEmployee.id);
    setWithdrawIntent(null);
    toast.go(describeWithdrawResult(res, rate));
    setWithdrawAmount('');
    setProcessingWithdrawal(false);

    // Post-success refreshes are a SEPARATE concern from the withdrawal
    // outcome. A failed eligibility/history refresh must never misreport an
    // already-confirmed payout as unknown or refused.
    try {
      await Promise.all([
        eligibilityQuery.refetch({ throwOnError: true }),
        historyQuery.refetch({ throwOnError: true }),
      ]);
      queryClient.invalidateQueries({ queryKey: ['payroll-ewa', 'summary'] });
    } catch (refreshErr) {
      console.error(refreshErr);
      toast.neutral('Withdrawal confirmed by the server — EWA details failed to refresh', {
        description: 'The payout succeeded; only the on-screen balance/history failed to reload. Reopen the EWA portal to see the updated figures.',
      });
    }
  };

  // ── Rights ───────────────────────────────────────────────────────────────
  if (unresolved) {
    return (
      <div data-testid="payroll-loading">
        <PageHead title="Payroll" lede="What each person is owed for the month, and early wage access." />
        <div className="i-stat-row">{[0, 1, 2, 3].map((i) => <StatCard key={i} label="Loading" loading />)}</div>
      </div>
    );
  }
  if (!canView) {
    return (
      <div data-testid="payroll-refused">
        <PageHead title="Payroll" lede="What each person is owed for the month, and early wage access." />
        <Card><Empty
          icon={ShieldAlert}
          title="Payroll is not open to you"
          body="Seeing payroll needs the “payroll.view” right. Ask the owner to add it in Settings, under Team Access."
        /></Card>
      </div>
    );
  }

  const summaryFailed = summaryQuery.isError;
  const recordsFailure = recordsQuery.isError ? failure(recordsQuery.error, { what: 'the payroll records', right: 'payroll.view' }) : null;
  const summaryFailure = summaryQuery.isError ? failure(summaryQuery.error, { what: 'the payroll figures', right: 'payroll.view' }) : null;
  const ewaFailure = ewaSummaryQuery.isError ? failure(ewaSummaryQuery.error, { what: 'early wage access', right: 'ewa.manage' }) : null;

  const tabOptions = [
    { value: 'payroll', label: 'Payroll' },
    ...(canEwa ? [{ value: 'ewa', label: 'EWA Management' }] : []),
  ];

  return (
    <div>
      <PageHead
        title="Payroll"
        lede="What each person is owed for the month, and early wage access. Amounts are in cedis at the current rate."
        actions={tab === 'payroll' && (
          <>
            <div style={{ width: 200 }}>
              <Select
                aria-label="Payroll period"
                value={period}
                onChange={(e) => { setPeriod(e.target.value); setLastRun(null); }}
                options={periods}
              />
            </div>
            {canProcess && (
              <Button variant="primary" icon={Zap} busy={processMutation.isPending} onClick={() => processMutation.mutate()}>
                Process payroll for {periodLabel}
              </Button>
            )}
          </>
        )}
      >
        {tabOptions.length > 1 && <Tabs value={tab} onValueChange={setTab} options={tabOptions} label="Payroll sections" />}
      </PageHead>

      {tab === 'payroll' ? (
        <>
          <div className="i-stat-row">
            <StatCard label="Gross wages" icon={Banknote} value={payFigure(summary?.pay, 'gross', summary?.totalGross, rate)}
              hint={summary ? `${summary.totalEmployees} on the register` : undefined}
              loading={summaryQuery.isLoading} failed={summaryFailed} testId="payroll-gross" />
            <StatCard label="Net wages" icon={Wallet} value={payFigure(summary?.pay, 'net', summary?.totalNet, rate)}
              hint={summary?.pay?.withoutFigure > 0 ? `${summary.pay.withoutFigure} without a figure` : 'After EWA taken back'}
              loading={summaryQuery.isLoading} failed={summaryFailed} testId="payroll-net" />
            <StatCard label="EWA taken back" icon={ArrowUpCircle} value={payFigure(summary?.pay, 'takenEarly', summary?.totalEwa, rate)}
              hint="Early withdrawals deducted"
              loading={summaryQuery.isLoading} failed={summaryFailed} testId="payroll-ewa-taken" />
            <StatCard label="Overtime" icon={TrendingUp} value={payFigure(summary?.pay, 'overtime', summary?.totalOvertime, rate)}
              loading={summaryQuery.isLoading} failed={summaryFailed} testId="payroll-overtime" />
            <StatCard label="Waiting to be paid" icon={Clock} value={summary?.pending}
              tone={summary?.pending > 0 ? 'hold' : 'neutral'}
              hint={summary ? `${summary.processed} paid · ${summary.failed} failed` : undefined}
              loading={summaryQuery.isLoading} failed={summaryFailed} testId="payroll-pending" />
          </div>
          {summaryFailed && (
            <div style={{ marginTop: 12 }}>
              <Failed inline title={summaryFailure.title} onRetry={() => summaryQuery.refetch()} />
            </div>
          )}

          {lastRun && lastRun.reasons.length > 0 && (
            <div className="i-banner i-banner--hold" role="status" style={{ marginTop: 16 }}>
              <AlertTriangle size={18} strokeWidth={1.75} aria-hidden />
              <div className="i-banner__body">
                <div className="i-banner__title">
                  {lastRun.done} of {lastRun.total} worked out for {lastRun.period}
                </div>
                <ul style={{ margin: '4px 0 0', paddingLeft: 18, listStyle: 'disc' }}>
                  {lastRun.reasons.map((r) => <li key={r.reason}>{r.reason}{r.count > 1 ? ` (${r.count} people)` : ''}</li>)}
                </ul>
              </div>
            </div>
          )}

          <section className="i-section" style={{ marginTop: 32, gridTemplateColumns: 'minmax(0, 1fr)' }}>
            <div className="i-section__head">
              <div>
                <h2 className="i-h2">Payroll register</h2>
                <p className="i-section__lede">Pay, deductions and what is left for {periodLabel}.{payrollDisburse === false && ' Pay your team yourself for now: paying them from here is not open yet.'}</p>
              </div>
              {canDisburse && pendingRecords.length > 0 && (
                <Button icon={CheckCircle2} busy={disbursingAll} onClick={handleDisburseAll}>
                  Disburse all pending payments
                </Button>
              )}
            </div>

            {recordsQuery.isLoading ? (
              <Card><CardBody>
                <div style={{ display: 'grid', gap: 10 }}>
                  <Skel h={14} /><Skel h={34} /><Skel h={34} /><Skel h={34} />
                </div>
              </CardBody></Card>
            ) : recordsFailure ? (
              <Card><Failed title={recordsFailure.title} body={recordsFailure.body} onRetry={() => recordsQuery.refetch()} /></Card>
            ) : records.length === 0 ? (
              <Card><Empty
                icon={Banknote}
                title={`No payroll for ${periodLabel} yet`}
                body={canProcess
                  ? `Process payroll to work out what each person is owed. ${payrollDisburse === true ? 'Nothing is paid until you disburse it.' : 'It does not pay anyone.'}`
                  : 'Payroll has not been processed for this month.'}
                action={canProcess && (
                  <Button icon={Zap} busy={processMutation.isPending} onClick={() => processMutation.mutate()}>
                    Process payroll
                  </Button>
                )}
              /></Card>
            ) : (
              <Card>
                <div className="i-table-wrap">
                  <table className="i-table" data-testid="payroll-register">
                    <thead>
                      <tr>
                        <th>Employee</th>
                        <th>Pay type</th>
                        <th data-numeric>Gross</th>
                        <th data-numeric>Deductions</th>
                        <th data-numeric>Net</th>
                        <th>Status</th>
                        <th data-numeric>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {records.map((record) => {
                        const name = personName(record.employee?.user);
                        const ewaTaken = num(record.ewaDeduction) || 0;
                        return (
                          <tr key={record.id}>
                            <td style={{ paddingBlock: 10 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                                <Avatar name={name} size={32} />
                                <div style={{ minWidth: 0 }}>
                                  <div style={{ fontWeight: 500, color: 'var(--text)' }}>{name}</div>
                                  <div className="i-small">{record.employee?.title || roleWords(record.employee?.role)}</div>
                                </div>
                              </div>
                            </td>
                            <td>{PAY_TYPE_WORDS[record.payrollType] || record.payrollType || 'Salary'}</td>
                            <td data-numeric>{payFigure(record.pay, 'gross', record.grossAmount, rate)}</td>
                            <td data-numeric style={{ paddingBlock: 10 }}>
                              {inCedis(record) ? fmtGhs(record.pay.takenEarly) : usdc(deductionsOf(record))}
                              {ewaTaken > 0 && !inCedis(record) && <div className="i-small i-num" style={{ whiteSpace: 'nowrap' }}>incl. {usdc(ewaTaken)} EWA</div>}
                            </td>
                            <td data-numeric style={{ fontWeight: 600, color: (num(record.netAmount) || 0) < 0 ? 'var(--stop)' : 'var(--text)' }}>{payFigure(record.pay, 'net', record.netAmount, rate)}</td>
                            <td style={{ paddingBlock: 10 }}>
                              <StatusTag status={record.status} />
                              {record.failureReason && (
                                <div className="i-small" style={{ color: 'var(--stop)', marginTop: 4, maxWidth: 220 }}>{record.failureReason}</div>
                              )}
                            </td>
                            <td data-numeric>
                              <div style={{ display: 'inline-flex', gap: 6 }}>
                                <Button size="sm" variant="ghost" onClick={() => setSelectedRecord(record)}>View breakdown</Button>
                                {canDisburse && record.status === 'PENDING' && !inCedis(record) && (
                                  <Button size="sm" busy={disbursingId === record.id} onClick={() => handleDisburseSingle(record.id)}>
                                    Disburse
                                  </Button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </Card>
            )}
          </section>
        </>
      ) : (
        <>
          <div className="i-stat-row">
            <StatCard label="Accrued across people" icon={TrendingUp} value={usdc(ewaSummary?.totalAccrued)}
              hint={ewaSummary ? `${ewaSummary.totalEmployees} active ${ewaSummary.totalEmployees === 1 ? 'person' : 'people'}` : undefined}
              loading={ewaSummaryQuery.isLoading} failed={ewaSummaryQuery.isError} testId="ewa-accrued" />
            <StatCard label="Taken early" icon={ArrowUpCircle} value={usdc(ewaSummary?.totalWithdrawn)}
              loading={ewaSummaryQuery.isLoading} failed={ewaSummaryQuery.isError} testId="ewa-withdrawn" />
            <StatCard label="Still to be earned out" icon={Wallet} value={usdc(ewaSummary?.totalOutstanding)}
              hint="Accrued minus taken early"
              loading={ewaSummaryQuery.isLoading} failed={ewaSummaryQuery.isError} testId="ewa-outstanding" />
          </div>

          <section className="i-section" style={{ marginTop: 32, gridTemplateColumns: 'minmax(0, 1fr)' }}>
            <div className="i-section__head">
              <div>
                <h2 className="i-h2">Early wage access</h2>
                <p className="i-section__lede">What each active person has earned, taken early, and can still take now (up to 30% of what they have accrued).{earlyWageWithdraw === false && ' Paying wages early from here is not open yet.'}</p>
              </div>
            </div>

            {ewaSummaryQuery.isLoading ? (
              <Card><CardBody><div style={{ display: 'grid', gap: 10 }}><Skel h={14} /><Skel h={34} /><Skel h={34} /></div></CardBody></Card>
            ) : ewaFailure ? (
              <Card><Failed title={ewaFailure.title} body={ewaFailure.body} onRetry={() => ewaSummaryQuery.refetch()} /></Card>
            ) : registry.length === 0 ? (
              <Card><Empty
                icon={Users}
                title="No active employees"
                body="People appear here once they are added as employees and have clocked shifts."
              /></Card>
            ) : (
              <Card>
                <div className="i-table-wrap">
                  <table className="i-table" data-testid="ewa-registry">
                    <thead>
                      <tr>
                        <th>Employee</th>
                        <th data-numeric>Accrued wages</th>
                        <th data-numeric>Taken early</th>
                        <th data-numeric>Can take now</th>
                        <th>Status</th>
                        <th data-numeric>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {registry.map((emp) => {
                        const name = personName(emp);
                        const eligible = (num(emp.available) || 0) >= 1;
                        return (
                          <tr key={emp.id}>
                            <td>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                                <Avatar name={name} size={32} />
                                <span style={{ fontWeight: 500, color: 'var(--text)' }}>{name}</span>
                              </div>
                            </td>
                            <td data-numeric>{num(emp.accruedGhs) !== null ? fmtGhs(emp.accruedGhs) : usdc(emp.accrued)}</td>
                            <td data-numeric>{usdc(emp.withdrawn)}</td>
                            <td data-numeric style={{ fontWeight: 600 }}>{usdc(emp.available)}</td>
                            <td>{eligible ? <Tag tone="go">Eligible</Tag> : <Tag tone="neutral">Nothing to take</Tag>}</td>
                            <td data-numeric><Button size="sm" onClick={() => handleSelectEmployeeEwa(emp)}>Manage EWA</Button></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </Card>
            )}
          </section>
        </>
      )}

      {/* Breakdown */}
      <Dialog open={!!selectedRecord} onClose={() => setSelectedRecord(null)} title="Payroll breakdown" width={480}>
        {selectedRecord && <Breakdown record={selectedRecord} onClose={() => setSelectedRecord(null)} />}
      </Dialog>

      {/* Early wage access for one person */}
      <Dialog open={isEwaModalOpen} onClose={closeEwa} title="Early wage access" width={520}>
        {selectedEmployee && (
          <div className="i-stack">
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <Avatar name={personName(selectedEmployee)} size={36} />
              <div className="i-h3">{personName(selectedEmployee)}</div>
            </div>

            {eligibilityQuery.isLoading ? (
              <div style={{ display: 'grid', gap: 10 }}><Skel h={22} /><Skel h={52} /></div>
            ) : eligibilityQuery.isError && !eligibility ? (
              <Failed inline
                title={failure(eligibilityQuery.error, { what: 'this person’s early wage access', right: 'ewa.manage' }).title}
                onRetry={() => eligibilityQuery.refetch()} />
            ) : (
              <div style={{ display: 'grid', gap: 14 }}>
                {num(eligibility?.accruedWages) !== null ? (
                  <>
                    <div className="i-well" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 16, padding: 16 }}>
                      <div style={{ display: 'grid', gap: 4 }}>
                        <p className="i-caption">Earned so far</p>
                        <div className="i-num" style={bigFigure}>{usdc(eligibility.accruedWages)}</div>
                      </div>
                      <div style={{ display: 'grid', gap: 4, textAlign: 'right' }}>
                        <p className="i-caption">Can take now</p>
                        <div className="i-num" style={bigFigure}>{usdc(eligibility.remainingWithdrawable)}</div>
                      </div>
                    </div>
                    <div>
                      <div className="i-small" style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginBottom: 8 }}>
                        <span>Taken early of the {eligibility.limitPercent ?? 30}% allowed</span>
                        <span className="i-num">{usdc(eligibility.alreadyWithdrawn)} / {usdc(eligibility.maxWithdrawable)}</span>
                      </div>
                      <Progress value={num(eligibility.alreadyWithdrawn) || 0} max={num(eligibility.maxWithdrawable) || 1} />
                    </div>
                  </>
                ) : null}
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingBlock: 12, borderBlock: '1px solid var(--line)' }}>
                  <span style={{ fontWeight: 500, color: 'var(--text)' }}>Early wage status</span>
                  {eligibility?.eligible
                    ? <Tag tone="go">Eligible for withdrawal</Tag>
                    : <Tag tone="stop">{eligibility?.reason || 'Not available right now'}</Tag>}
                </div>
              </div>
            )}

            {/* Unresolved withdrawal recovery — the only path that can retire an
                unknown-outcome request is an explicit operator action: retry the
                preserved request. */}
            {withdrawIntent?.unresolved && (
              <div data-testid="unresolved-withdrawal-banner" className="i-banner i-banner--hold">
                <AlertTriangle size={18} strokeWidth={1.75} aria-hidden />
                <div className="i-banner__body" style={{ display: 'grid', gap: 6 }}>
                  <p className="i-banner__title">
                    Unresolved withdrawal — {intentText(withdrawIntent)} may have gone through
                  </p>
                  <p>
                    An earlier request for this employee received no server answer. Its original request ID is preserved: retrying the same amount reuses it, so the backend replays the committed withdrawal and cannot pay twice. The request cannot be discarded — it stays preserved until the server gives an authoritative answer.
                  </p>
                  <p>
                    If the retry cannot reach the server, check this employee&rsquo;s EWA history for the committed withdrawal and contact support for manual reconciliation.
                  </p>
                  <div style={{ marginTop: 4 }}>
                    {canPayEarly && <Button type="button" size="sm" onClick={handleWithdrawEwaSubmit}>Retry same request</Button>}
                  </div>
                </div>
              </div>
            )}

            {/* Withdrawal form: only for someone eligible with something left to take. */}
            {canPayEarly && eligibility?.eligible && (num(eligibility.remainingWithdrawable) || 0) > 0 && (
              <form onSubmit={handleWithdrawEwaSubmit} style={{ display: 'grid', gap: 12 }}>
                <Input
                  label="Withdraw amount (GH₵)"
                  hint={rate === null ? CEDI_ENTRY_CLOSED : `The most to take now is ${usdc(eligibility.remainingWithdrawable)}.`}
                  disabled={rate === null}
                  placeholder="0.00"
                  data-testid="withdraw-amount-input"
                  // Cedis, kept as the text that was typed (never a float):
                  // withdrawAmountFromCedis() makes the exact amount to send.
                  // The cap is a UI-side hint; the server re-validates.
                  type="text"
                  inputMode="decimal"
                  pattern="\d+(\.\d{1,2})?"
                  value={withdrawAmount}
                  onChange={(e) => setWithdrawAmount(e.target.value)}
                  required
                />
                <Button type="submit" variant="primary" icon={Zap} busy={processingWithdrawal}>
                  Disburse Early Wage Advance
                </Button>
              </form>
            )}

            {/* History */}
            <div style={{ display: 'grid', gap: 8 }}>
              <p className="i-caption">Withdrawal history</p>
              {historyQuery.isLoading ? (
                <Skel h={34} />
              ) : historyQuery.isError && !historyQuery.data ? (
                <Failed inline title="The history could not be loaded just now." onRetry={() => historyQuery.refetch()} />
              ) : history.length === 0 ? (
                <p className="i-muted">No early wage withdrawals yet.</p>
              ) : (
                <div className="i-rows" style={{ maxHeight: 200, overflowY: 'auto' }}>
                  {history.map((w, i) => (
                    <div key={w.id || i} className="i-row" style={{ minHeight: 52, paddingBlock: 8 }}>
                      <div className="i-row__main">
                        <div className="i-row__title i-num" style={{ fontWeight: 600 }}>{usdc(Math.abs(num(w.amount) ?? 0))}</div>
                        <div className="i-row__meta">{dateTime(w.createdAt)}</div>
                      </div>
                      <div className="i-row__end"><Tag tone="go">Paid out</Tag></div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <Button onClick={closeEwa}>Close</Button>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
}

function Row({ label, value, strong }) {
  return (
    <div style={{
      display: 'flex', justifyContent: 'space-between', gap: 12, padding: strong ? '8px 0 0' : '4px 0',
      borderTop: strong ? '1px solid var(--line)' : undefined, marginTop: strong ? 4 : 0,
      font: `${strong ? 600 : 400} 14px/1.45 var(--font)`, color: strong ? 'var(--text)' : 'var(--text-2)',
    }}>
      <span>{label}</span>
      <span className="i-num" style={{ whiteSpace: 'nowrap' }}>{value}</span>
    </div>
  );
}

function Breakdown({ record, onClose }) {
  const { rate } = useCediRate();
  const usdc = (v) => usdcAt(v, rate);
  const name = personName(record.employee?.user);
  const bonus = num(record.bonusAmount) || 0;
  const tips = num(record.tipsAmount) || 0;
  const totalDeductions = deductionsOf(record);
  // A deduction the server did not send is a dash, not a 0.00 line.
  const minus = (v) => (num(v) === null ? null : -num(v));
  return (
    <div className="i-stack" style={{ gap: 20 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <Avatar name={name} size={36} />
        <div style={{ minWidth: 0, display: 'grid', gap: 2 }}>
          <div className="i-h3">{name}</div>
          <div className="i-small">{record.employee?.title || roleWords(record.employee?.role)} · {record.period}</div>
        </div>
        <div style={{ marginLeft: 'auto' }}><StatusTag status={record.status} /></div>
      </div>

      <div style={{ display: 'grid' }}>
        <p className="i-caption" style={{ marginBottom: 4 }}>Earnings</p>
        <Row label={record.payrollType === 'HOURLY' ? `Regular pay (${num(record.totalHours) ?? 0} h worked)` : 'Regular pay'} value={payFigure(record.pay, 'base', record.baseAmount, rate)} />
        <Row label={`Overtime (${num(record.overtimeHours) ?? 0} h)`} value={payFigure(record.pay, 'overtime', record.overtimeAmount, rate)} />
        {bonus > 0 && <Row label="Bonus" value={usdc(bonus)} />}
        {tips > 0 && <Row label="Tips" value={usdc(tips)} />}
        <Row label="Gross earnings" value={payFigure(record.pay, 'gross', record.grossAmount, rate)} strong />
      </div>

      <div style={{ display: 'grid' }}>
        <p className="i-caption" style={{ marginBottom: 4 }}>Deductions</p>
        <Row label="Tax withheld" value={usdc(minus(record.taxAmount))} />
        <Row label="Other deductions" value={usdc(minus(record.deductionAmount))} />
        <Row label="Early wage access taken" value={inCedis(record) ? fmtGhs(minus(record.pay.takenEarly)) : usdc(minus(record.ewaDeduction))} />
        <Row label="Total deductions" value={inCedis(record) ? fmtGhs(minus(record.pay.takenEarly)) : usdc(totalDeductions)} strong />
      </div>

      <div className="i-well" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: 16 }}>
        <div style={{ display: 'grid', gap: 2 }}>
          <div style={{ fontWeight: 600, color: 'var(--text)' }}>Net pay</div>
          <div className="i-small">{record.status === 'PROCESSED' ? 'Paid to the employee' : 'What they will be paid'}</div>
        </div>
        <div className="i-num" style={{ ...bigFigure, color: (num(record.netAmount) || 0) < 0 ? 'var(--stop)' : 'var(--text)' }}>{payFigure(record.pay, 'net', record.netAmount, rate)}</div>
      </div>

      {record.paidAt && <p className="i-small" style={{ textAlign: 'right' }}>Paid on {dateOnly(record.paidAt)}</p>}
      {record.failureReason && (
        <div className="i-banner i-banner--stop">
          <AlertTriangle size={18} strokeWidth={1.75} aria-hidden />
          <div className="i-banner__body">
            <span className="i-banner__title">{record.status === 'FAILED' ? 'Disbursement failed' : 'Not fully paid'}:</span> {record.failureReason}
          </div>
        </div>
      )}
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <Button onClick={onClose}>Close</Button>
      </div>
    </div>
  );
}

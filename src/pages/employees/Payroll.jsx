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
import { ArrowUpCircle, Banknote, CheckCircle2, Clock, ShieldAlert, TrendingUp, Users, Wallet, Zap } from 'lucide-react';

import { payrollApi, ewaApi } from '@/lib/marketplaceApi';
import {
  Avatar, Button, Card, CardBody, Dialog, Empty, Failed, Input, PageHead, Progress, Select, Skel, StatCard, Tabs, Tag,
} from '@/components/instrument';
import { toast } from '@/lib/toast';
import { dateOnly, dateTime, failure, num, personName, said, useRights, usdc } from '@/lib/peopleKit';
import {
  normalizeAmountInput,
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
const deductionsOf = (r) => (num(r.deductionAmount) || 0) + (num(r.taxAmount) || 0) + (num(r.ewaDeduction) || 0);

function StatusTag({ status }) {
  const s = STATUS[status] || { tone: 'neutral', label: status || 'Unknown' };
  return <Tag tone={s.tone}>{s.label}</Tag>;
}

export default function Payroll() {
  const queryClient = useQueryClient();
  const { can, unresolved } = useRights();
  const canView = can('payroll.view');
  const canProcess = can('payroll.process');
  const canDisburse = can('payroll.disburse');
  const canEwa = can('ewa.manage');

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
  const handleSelectEmployeeEwa = (emp) => {
    setSelectedEmployee(emp);
    // Recover any unresolved withdrawal identity for THIS employee first: a
    // request that got no server answer may have committed, and its key is
    // the only thing that makes a later retry safe. The recovery is made
    // explicit (banner + prefilled retry below) — never silent.
    const stored = loadUnresolvedWithdrawIntent(emp.id);
    setWithdrawIntent(stored
      ? { key: stored.key, fingerprint: stored.fingerprint, amount: stored.amount, unresolved: true }
      : null);
    setWithdrawAmount(stored ? stored.amount : '');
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
  //  - the amount travels as the operator's EXACT decimal string, never a
  //    JS float, so no monetary value is rounded or normalized on the wire;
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
    if (!canEwa) {
      toast.stop('You do not have permission to manage early wage access');
      return;
    }
    const amount = normalizeAmountInput(withdrawAmount);
    if (!amount || Number(amount) <= 0) {
      toast.stop('Enter an exact amount in USDC (plain decimal, up to 8 places), e.g. 25.50');
      return;
    }

    const intentInput = { employeeId: selectedEmployee.id, amount };
    const fingerprint = withdrawIntentFingerprint(intentInput);

    // The durable unresolved record is authoritative. While a withdrawal
    // for THIS employee is unresolved, a DIFFERENT amount must not be
    // submitted: that would silently abandon an in-flight identity which
    // may have committed, and minting a fresh key in its place is exactly
    // the second-payout risk. Recovery of the unresolved request is
    // explicit (retry it, or discard it with a clear warning) — never a
    // silent bypass via a changed amount.
    const storedUnresolved = loadUnresolvedWithdrawIntent(selectedEmployee.id);
    if (storedUnresolved && storedUnresolved.fingerprint !== fingerprint) {
      toast.stop(`An earlier withdrawal of ${storedUnresolved.amount} USDC is still unresolved`, {
        description: 'That request may have gone through — retry the same amount (its original request ID is preserved and the backend cannot pay twice). A different amount cannot be submitted until the earlier request is authoritatively resolved; if the retry cannot complete, check this employee\'s EWA history and contact support for reconciliation.',
      });
      return;
    }

    // Same intent → reuse the identity (state copy, or the durable record
    // after a reopen/reload). A retry must reach the server's replay path.
    let key = resolveWithdrawIntentKey(withdrawIntent, intentInput)
      || (storedUnresolved && storedUnresolved.fingerprint === fingerprint ? storedUnresolved.key : null);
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
    if (!ensureDurableWithdrawIntent({ employeeId: selectedEmployee.id, key, amount, fingerprint })) {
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
          ? { ...prev, unresolved: true, amount }
          : { key, fingerprint, amount, unresolved: true });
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
        ? { ...prev, unresolved: true, amount }
        : { key, fingerprint, amount, unresolved: true });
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
    toast.go(describeWithdrawResult(res));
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
        lede="What each person is owed for the month, and early wage access. All amounts are in USDC."
        actions={tab === 'payroll' && (
          <>
            <Select
              aria-label="Payroll period"
              value={period}
              onChange={(e) => { setPeriod(e.target.value); setLastRun(null); }}
              options={periods}
            />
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
            <StatCard label="Gross wages" icon={Banknote} value={usdc(summary?.totalGross)}
              hint={summary ? `${summary.totalEmployees} on the register` : undefined}
              loading={summaryQuery.isLoading} failed={summaryFailed} testId="payroll-gross" />
            <StatCard label="Net wages" icon={Wallet} value={usdc(summary?.totalNet)}
              hint="After EWA taken back"
              loading={summaryQuery.isLoading} failed={summaryFailed} testId="payroll-net" />
            <StatCard label="EWA taken back" icon={ArrowUpCircle} value={usdc(summary?.totalEwa)}
              hint="Early withdrawals deducted"
              loading={summaryQuery.isLoading} failed={summaryFailed} testId="payroll-ewa-taken" />
            <StatCard label="Overtime" icon={TrendingUp} value={usdc(summary?.totalOvertime)}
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
            <Card style={{ marginTop: 16 }}>
              <CardBody>
                <div style={{ font: '620 13px/1.4 var(--font)', color: 'var(--text)' }}>
                  {lastRun.done} of {lastRun.total} worked out for {lastRun.period}
                </div>
                <ul style={{ margin: '6px 0 0', paddingLeft: 18, font: '400 12.5px/1.5 var(--font)', color: 'var(--text-2)' }}>
                  {lastRun.reasons.map((r) => <li key={r.reason}>{r.reason}{r.count > 1 ? ` (${r.count} people)` : ''}</li>)}
                </ul>
              </CardBody>
            </Card>
          )}

          <section className="i-section" style={{ marginTop: 24 }}>
            <div className="i-section__head">
              <div>
                <h2 className="i-h2">Payroll register</h2>
                <p className="i-section__lede">Pay, deductions and what is left for {periodLabel}.</p>
              </div>
              {canDisburse && pendingRecords.length > 0 && (
                <Button variant="primary" icon={CheckCircle2} busy={disbursingAll} onClick={handleDisburseAll}>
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
                  ? 'Process payroll to work out what each person is owed. Nothing is paid until you disburse it.'
                  : 'Payroll has not been processed for this month.'}
                action={canProcess && (
                  <Button variant="primary" icon={Zap} busy={processMutation.isPending} onClick={() => processMutation.mutate()}>
                    Process payroll
                  </Button>
                )}
              /></Card>
            ) : (
              <Card flush>
                <div style={{ overflowX: 'auto' }}>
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
                            <td>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                <Avatar name={name} size={28} />
                                <div>
                                  <div style={{ fontWeight: 600, color: 'var(--text)' }}>{name}</div>
                                  <div style={{ fontSize: 12, color: 'var(--text-3)' }}>{record.employee?.title || roleWords(record.employee?.role)}</div>
                                </div>
                              </div>
                            </td>
                            <td><Tag tone="neutral">{record.payrollType === 'HOURLY' ? 'Hourly' : record.payrollType === 'SALARY' ? 'Salary' : record.payrollType || 'Salary'}</Tag></td>
                            <td data-numeric>{usdc(record.grossAmount)}</td>
                            <td data-numeric>
                              {usdc(-deductionsOf(record))}
                              {ewaTaken > 0 && <div style={{ fontSize: 11, color: 'var(--hold)' }}>incl. {usdc(ewaTaken)} EWA</div>}
                            </td>
                            <td data-numeric style={{ fontWeight: 620, color: (num(record.netAmount) || 0) < 0 ? 'var(--stop)' : 'var(--text)' }}>{usdc(record.netAmount)}</td>
                            <td>
                              <StatusTag status={record.status} />
                              {record.failureReason && (
                                <div style={{ fontSize: 11, color: 'var(--stop)', marginTop: 3, maxWidth: 220 }}>{record.failureReason}</div>
                              )}
                            </td>
                            <td data-numeric>
                              <div style={{ display: 'inline-flex', gap: 6 }}>
                                <Button size="xs" onClick={() => setSelectedRecord(record)}>View breakdown</Button>
                                {canDisburse && record.status === 'PENDING' && (
                                  <Button size="xs" variant="primary" busy={disbursingId === record.id} onClick={() => handleDisburseSingle(record.id)}>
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

          <section className="i-section" style={{ marginTop: 24 }}>
            <div className="i-section__head">
              <div>
                <h2 className="i-h2">Early wage access</h2>
                <p className="i-section__lede">What each active person has earned, taken early, and can still take now (up to 30% of what they have accrued).</p>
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
              <Card flush>
                <div style={{ overflowX: 'auto' }}>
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
                              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                <Avatar name={name} size={28} />
                                <span style={{ fontWeight: 600, color: 'var(--text)' }}>{name}</span>
                              </div>
                            </td>
                            <td data-numeric>{usdc(emp.accrued)}</td>
                            <td data-numeric>{usdc(emp.withdrawn)}</td>
                            <td data-numeric style={{ fontWeight: 620 }}>{usdc(emp.available)}</td>
                            <td>{eligible ? <Tag tone="go">Eligible</Tag> : <Tag tone="neutral">Nothing to take</Tag>}</td>
                            <td data-numeric><Button size="xs" onClick={() => handleSelectEmployeeEwa(emp)}>Manage EWA</Button></td>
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
          <div style={{ display: 'grid', gap: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Avatar name={personName(selectedEmployee)} size={36} />
              <div style={{ fontWeight: 620, color: 'var(--text)' }}>{personName(selectedEmployee)}</div>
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
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, padding: 14, borderRadius: 'var(--r3)', background: 'var(--surface-sunk)' }}>
                      <div>
                        <div style={{ font: '560 11px/1.2 var(--font)', letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--text-3)' }}>Earned so far</div>
                        <div style={{ font: '640 22px/1.3 var(--font)', color: 'var(--text)', fontVariantNumeric: 'tabular-nums' }}>{usdc(eligibility.accruedWages)}</div>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <div style={{ font: '560 11px/1.2 var(--font)', letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--text-3)' }}>Can take now</div>
                        <div style={{ font: '640 22px/1.3 var(--font)', color: 'var(--go)', fontVariantNumeric: 'tabular-nums' }}>{usdc(eligibility.remainingWithdrawable)}</div>
                      </div>
                    </div>
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', font: '500 12px/1.4 var(--font)', color: 'var(--text-3)', marginBottom: 6 }}>
                        <span>Taken early of the {eligibility.limitPercent ?? 30}% allowed</span>
                        <span style={{ fontVariantNumeric: 'tabular-nums' }}>{usdc(eligibility.alreadyWithdrawn)} / {usdc(eligibility.maxWithdrawable)}</span>
                      </div>
                      <Progress value={num(eligibility.alreadyWithdrawn) || 0} max={num(eligibility.maxWithdrawable) || 1} />
                    </div>
                  </>
                ) : null}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingBlock: 10, borderBlock: '1px solid var(--line)' }}>
                  <span style={{ fontWeight: 560, color: 'var(--text)' }}>Early wage status</span>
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
              <div
                data-testid="unresolved-withdrawal-banner"
                style={{ borderRadius: 'var(--r3)', border: '1px solid var(--hold-edge)', background: 'var(--hold-bg)', padding: 12 }}
              >
                <p style={{ margin: 0, font: '620 13px/1.4 var(--font)', color: 'var(--hold)' }}>
                  Unresolved withdrawal — {withdrawIntent.amount} USDC may have gone through
                </p>
                <p style={{ margin: '4px 0 0', font: '400 12px/1.5 var(--font)', color: 'var(--text-2)' }}>
                  An earlier request for this employee received no server answer. Its original request ID is preserved: retrying the same amount reuses it, so the backend replays the committed withdrawal and cannot pay twice. The request cannot be discarded — it stays preserved until the server gives an authoritative answer.
                </p>
                <p style={{ margin: '4px 0 0', font: '400 12px/1.5 var(--font)', color: 'var(--text-2)' }}>
                  If the retry cannot reach the server, check this employee&rsquo;s EWA history for the committed withdrawal and contact support for manual reconciliation.
                </p>
                <div style={{ marginTop: 8 }}>
                  <Button type="button" size="sm" variant="primary" onClick={handleWithdrawEwaSubmit}>Retry same request</Button>
                </div>
              </div>
            )}

            {/* Withdrawal form: only for someone eligible with something left to take. */}
            {eligibility?.eligible && (num(eligibility.remainingWithdrawable) || 0) > 0 && (
              <form onSubmit={handleWithdrawEwaSubmit} style={{ display: 'grid', gap: 10 }}>
                <Input
                  label="Withdraw Amount"
                  hint={`USDC, up to 8 decimal places. The most to take now is ${usdc(eligibility.remainingWithdrawable)}.`}
                  placeholder="0.00"
                  data-testid="withdraw-amount-input"
                  // The documented contract is an exact decimal string with up
                  // to 8 decimal places. A native number input (step 0.01)
                  // rejects that precision in the browser, so the input is
                  // text + inputMode with a pattern matching the contract
                  // exactly — the value stays a byte-exact string and
                  // normalizeAmountInput() re-validates it before submit. The
                  // cap is a UI-side hint; the server re-validates.
                  type="text"
                  inputMode="decimal"
                  pattern="\d+(\.\d{1,8})?"
                  value={withdrawAmount}
                  onChange={(e) => setWithdrawAmount(e.target.value)}
                  required
                />
                {canEwa && (
                  <Button type="submit" variant="primary" icon={Zap} busy={processingWithdrawal}>
                    Disburse Early Wage Advance
                  </Button>
                )}
              </form>
            )}

            {/* History */}
            <div>
              <div style={{ font: '620 12px/1.3 var(--font)', letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--text-3)', marginBottom: 8 }}>Withdrawal history</div>
              {historyQuery.isLoading ? (
                <Skel h={34} />
              ) : historyQuery.isError && !historyQuery.data ? (
                <Failed inline title="The history could not be loaded just now." onRetry={() => historyQuery.refetch()} />
              ) : history.length === 0 ? (
                <p style={{ margin: 0, font: '400 12.5px/1.5 var(--font)', color: 'var(--text-3)' }}>No early wage withdrawals yet.</p>
              ) : (
                <div style={{ display: 'grid', gap: 6, maxHeight: 180, overflowY: 'auto' }}>
                  {history.map((w, i) => (
                    <div key={w.id || i} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '8px 10px', borderRadius: 'var(--r2)', background: 'var(--surface-sunk)' }}>
                      <div>
                        <div style={{ fontWeight: 620, fontVariantNumeric: 'tabular-nums', color: 'var(--text)' }}>{usdc(Math.abs(num(w.amount) ?? 0))}</div>
                        <div style={{ fontSize: 11.5, color: 'var(--text-3)' }}>{dateTime(w.createdAt)}</div>
                      </div>
                      <Tag tone="go">Paid out</Tag>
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

function Row({ label, value, strong, tone }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '3px 0', fontWeight: strong ? 640 : 500, color: tone ? `var(--${tone})` : strong ? 'var(--text)' : 'var(--text-2)' }}>
      <span>{label}</span>
      <span style={{ fontVariantNumeric: 'tabular-nums' }}>{value}</span>
    </div>
  );
}

function Breakdown({ record, onClose }) {
  const name = personName(record.employee?.user);
  const bonus = num(record.bonusAmount) || 0;
  const tips = num(record.tipsAmount) || 0;
  const totalDeductions = deductionsOf(record);
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <Avatar name={name} size={36} />
        <div>
          <div style={{ fontWeight: 620, color: 'var(--text)' }}>{name}</div>
          <div style={{ fontSize: 12, color: 'var(--text-3)' }}>{record.employee?.title || roleWords(record.employee?.role)} · {record.period}</div>
        </div>
        <div style={{ marginLeft: 'auto' }}><StatusTag status={record.status} /></div>
      </div>

      <div style={{ display: 'grid', gap: 2 }}>
        <div style={{ font: '620 12px/1.3 var(--font)', letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--text-3)', marginBottom: 4 }}>Earnings</div>
        <Row label={record.payrollType === 'HOURLY' ? `Regular pay (${num(record.totalHours) ?? 0} h worked)` : 'Regular pay'} value={usdc(record.baseAmount)} />
        <Row label={`Overtime (${num(record.overtimeHours) ?? 0} h)`} value={usdc(record.overtimeAmount)} />
        {bonus > 0 && <Row label="Bonus" value={usdc(bonus)} tone="go" />}
        {tips > 0 && <Row label="Tips" value={usdc(tips)} tone="go" />}
        <Row label="Gross earnings" value={usdc(record.grossAmount)} strong />
      </div>

      <div style={{ display: 'grid', gap: 2 }}>
        <div style={{ font: '620 12px/1.3 var(--font)', letterSpacing: '0.05em', textTransform: 'uppercase', color: 'var(--text-3)', marginBottom: 4 }}>Deductions</div>
        <Row label="Tax withheld" value={usdc(-(num(record.taxAmount) || 0))} />
        <Row label="Other deductions" value={usdc(-(num(record.deductionAmount) || 0))} />
        <Row label="Early wage access taken" value={usdc(-(num(record.ewaDeduction) || 0))} tone="hold" />
        <Row label="Total deductions" value={usdc(-totalDeductions)} strong />
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: 14, borderRadius: 'var(--r3)', background: 'var(--surface-sunk)' }}>
        <div>
          <div style={{ fontWeight: 620, color: 'var(--text)' }}>Net pay</div>
          <div style={{ fontSize: 12, color: 'var(--text-3)' }}>{record.status === 'PROCESSED' ? 'Paid to the employee' : 'What they will be paid'}</div>
        </div>
        <div style={{ font: '660 22px/1.2 var(--font)', fontVariantNumeric: 'tabular-nums', color: (num(record.netAmount) || 0) < 0 ? 'var(--stop)' : 'var(--text)' }}>{usdc(record.netAmount)}</div>
      </div>

      {record.paidAt && <div style={{ fontSize: 12, color: 'var(--text-3)', textAlign: 'right' }}>Paid on {dateOnly(record.paidAt)}</div>}
      {record.failureReason && (
        <div style={{ padding: 10, borderRadius: 'var(--r3)', background: 'var(--stop-bg)', border: '1px solid var(--stop-edge)', color: 'var(--stop)', fontSize: 12.5 }}>
          <strong>{record.status === 'FAILED' ? 'Disbursement failed' : 'Not fully paid'}:</strong> {record.failureReason}
        </div>
      )}
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <Button onClick={onClose}>Close</Button>
      </div>
    </div>
  );
}

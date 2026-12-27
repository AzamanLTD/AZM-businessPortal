/**
 * Payroll: what each person is owed for a month, and early wage access.
 *
 * Built on what the server really does:
 *   - "Process payroll" works out a record for every active person for the
 *     month. A record starts PENDING (nothing paid); disbursing it pays the
 *     person from the owner's balance and makes it PROCESSED. FAILED and
 *     PARTIAL are states the server can set; they cannot be disbursed here.
 *   - Wages the business paid itself (cash, mobile money, bank) are marked as
 *     paid here. Azaman moves nothing: the payslip reads paid and the wage goes
 *     into the books. It can be taken back.
 *   - Pay agreed in cedis comes exact in `pay`; older rows are kept in USDC.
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
import { Do, Pair, Row as Line, Rows, Says, Stands, Who } from '@/components/rows/Rows';
import { toast } from '@/lib/toast';
import { dateOnly, dateTime, failure, num, personName, said, useRights, usdc as usdcAt } from '@/lib/peopleKit';
import { useCediRate } from '@/lib/CediRate';
import { CEDI_ENTRY_CLOSED, cediInput, fmtGhs, isCediInput, payCedis } from '@/lib/cedi';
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
 * `pay` holds the server's cedis, exact where the pay was agreed in cedis; a
 * dash there is a figure nobody knows. Without it only `older`, in USDC, is known.
 */
export const payFigure = (pay, key, older, rate) => (payCedis(pay, key) ?? usdcAt(older, rate));
const inCedis = (record) => Boolean(record?.pay) && !record.pay.approximate;
// How a business says it paid wages itself (services/businessOS/wagesByHand.js).
const HOW_PAID = [
  { how: 'CASH', label: 'Cash', words: 'in cash' },
  { how: 'MOMO', label: 'Mobile money', words: 'by mobile money' },
  { how: 'BANK', label: 'Bank', words: 'by bank' },
];
const paidByHand = (record) => (record?.status === 'PROCESSED' ? record.breakdown?.paidByHand ?? null : null);
const howWords = (hand) => HOW_PAID.find((h) => h.how === hand?.how)?.words ?? '';
/** Waiting, and what is left to pay is known to the pesewa: only then can it be marked. */
const canBeMarked = (record) => record.status === 'PENDING' && inCedis(record) && /^\d+(\.\d{1,2})?$/.test(String(record.pay.net ?? ''));
/** Exact sum of cedi texts ("2000.00"), counted in pesewas. */
const cediSum = (texts) => {
  const pesewas = texts.reduce((sum, text) => {
    const [whole, part = ''] = String(text).split('.');
    return sum + BigInt(whole) * 100n + BigInt(part.padEnd(2, '0'));
  }, 0n);
  return `${pesewas / 100n}.${String(pesewas % 100n).padStart(2, '0')}`;
};
const PAY_TYPE_WORDS = { HOURLY: 'Hourly', SALARY: 'Salary' };

// The large figure in a dialog: the same face as the words, figures of equal width.
const bigFigure = { fontSize: 30, fontWeight: 600, lineHeight: 1.15, letterSpacing: '-0.02em', color: 'var(--text)' };

function StatusTag({ status }) {
  const s = STATUS[status] || { tone: 'neutral', label: status || 'Unknown' };
  return <Tag tone={s.tone} mark={s.mark}>{s.label}</Tag>;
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
  // Saying "I paid this myself" moves no money, so it does not wait for that server switch.
  const canMark = can('payroll.disburse');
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
  const [marking, setMarking] = useState([]); // the payslips someone says they paid; empty: the question is closed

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
          description: 'Nothing has been paid yet.',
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
      toast.go('Payroll disbursed');
      refreshPayroll();
    } catch (err) {
      if (isUnknownOutcome(err)) {
        // No HTTP answer: the outcome is unknown, and calling it a failure
        // invites a blind retry. The backend's atomic claim ("already
        // disbursed or not pending") makes a retry safe, but the operator
        // should still verify status first.
        toast.stop('Connection lost — this payroll may have been disbursed', {
          description: 'Check the payroll status before retrying. Azaman refuses to settle an already-disbursed payroll twice.',
        });
      } else {
        // Definitive server refusal: surface the server's own message
        // (already disbursed, external-preference unsupported, snapshot
        // stale, 403 …) instead of a blanket "Disbursement failed".
        toast.stop(said(err, 'Disbursement refused by Azaman'));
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
        toast.go(`All ${ok} pending payroll payments disbursed`);
      } else if (unknown === 0) {
        const first = definitive[0]?.reason?.message || 'refused by Azaman';
        toast.stop(`${ok} of ${pendingRecords.length} payroll payments disbursed — ${definitive.length} refused`, {
          description: `Azaman said: ${first}`,
        });
      } else {
        toast.stop(`${ok} of ${pendingRecords.length} payroll payments confirmed — ${unknown} with unknown outcome`, {
          description: 'Some requests got no answer and may have gone through. Check payroll statuses before retrying; Azaman refuses to settle an already-disbursed payroll twice.',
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

  // ── Paid by the business itself ───────────────────────────────────────────
  const toMark = records.filter(canBeMarked);
  /** Refused, or no answer at all: what to say. The list is read again either way. */
  const notDone = (err, sorry) => {
    if (isUnknownOutcome(err)) toast.stop('No answer from Azaman', { description: 'Look at the list before you try again: it may have been saved.' });
    else toast.stop(said(err, sorry));
  };
  const markMutation = useMutation({
    mutationFn: ({ how }) => payrollApi.paidByHand({ how, records: marking.map((r) => ({ id: r.id, net: r.pay.net })) }),
    onSuccess: (res) => {
      const results = Array.isArray(res?.results) ? res.results : [];
      const paid = results.filter((r) => r.status === 'paid').length;
      const refused = results.filter((r) => r.status !== 'paid');
      if (results.length > 0 && refused.length === 0) {
        toast.go(paid === 1 ? `${personName(marking[0].employee?.user)} is marked as paid` : `${paid} people are marked as paid`);
      } else {
        toast.stop(marking.length === 1 ? 'Not marked as paid' : `${paid} of ${marking.length} marked as paid`, {
          description: [...new Set(refused.map((r) => r.message).filter(Boolean))].join(' ') || undefined,
        });
      }
    },
    onError: (err) => notDone(err, 'This could not be marked as paid'),
    onSettled: () => { setMarking([]); refreshPayroll(); },
  });
  const notPaidMutation = useMutation({
    mutationFn: (record) => payrollApi.notPaid(record.id),
    onSuccess: (_, record) => toast.go(`${personName(record.employee?.user)} is waiting to be paid again`),
    onError: (err) => notDone(err, 'This could not be taken back'),
    onSettled: () => { setSelectedRecord(null); refreshPayroll(); },
  });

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
        toast.stop(said(err, 'Withdrawal refused by Azaman'));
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
          description: 'The original request ID is preserved. Reopen this employee to retry the same request — the backend replays the committed withdrawal and cannot pay twice. If the retry cannot reach Azaman, check the EWA history and contact support for reconciliation.',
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
      toast.stop('Withdrawal outcome could not be confirmed — the answer was malformed', {
        description: 'The original request ID is preserved. Reopen this employee to retry the same request — the backend replays the committed withdrawal and cannot pay twice. If the retry cannot reach Azaman, check the EWA history and contact support for reconciliation.',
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
      toast.neutral('Withdrawal confirmed by Azaman — the figures could not be read again', {
        description: 'The payout succeeded; only the on-screen balance/history failed to reload. Open this person again to see the updated figures.',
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
    ...(canEwa ? [{ value: 'ewa', label: 'Early wages' }] : []),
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
            <StatCard label="Net wages" icon={Wallet} subject="money" value={payFigure(summary?.pay, 'net', summary?.totalNet, rate)}
              hint={summary?.pay?.withoutFigure > 0 ? `${summary.pay.withoutFigure} without a figure` : 'What people take home'}
              loading={summaryQuery.isLoading} failed={summaryFailed} testId="payroll-net" />
            <StatCard label="Waiting to be paid" icon={Clock} subject="wait" value={summary?.pending}
              hint={summary ? `${summary.processed} paid · ${summary.failed} failed` : undefined}
              loading={summaryQuery.isLoading} failed={summaryFailed} testId="payroll-pending" />
            <StatCard label="Gross wages" icon={Banknote} value={payFigure(summary?.pay, 'gross', summary?.totalGross, rate)}
              hint={summary ? `${summary.totalEmployees} on the register` : undefined}
              loading={summaryQuery.isLoading} failed={summaryFailed} testId="payroll-gross" />
            <StatCard label="Taken early" icon={ArrowUpCircle} value={payFigure(summary?.pay, 'takenEarly', summary?.totalEwa, rate)}
              hint="Wages paid before the day, now taken off"
              loading={summaryQuery.isLoading} failed={summaryFailed} testId="payroll-ewa-taken" />
            <StatCard label="Overtime" icon={TrendingUp} value={payFigure(summary?.pay, 'overtime', summary?.totalOvertime, rate)}
              loading={summaryQuery.isLoading} failed={summaryFailed} testId="payroll-overtime" />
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
                <p className="i-section__lede">Pay, deductions and what is left for {periodLabel}.{payrollDisburse === false && ` Pay your team yourself for now${canMark ? ' and mark it here' : ''}: paying them from here is not open yet.`}</p>
              </div>
              {canMark && toMark.length > 1 && (
                <Button icon={CheckCircle2} onClick={() => setMarking(toMark)}>Mark all as paid</Button>
              )}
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
              <Rows name="Payroll register" testId="payroll-register" dots={false} head={['Employee', 'To pay', 'Wages before', 'How it stands', '']}>
                {records.map((record) => {
                  const name = personName(record.employee?.user);
                  const ewaTaken = num(record.ewaDeduction) || 0;
                  const taken = Math.abs(num(inCedis(record) ? record.pay.takenEarly : deductionsOf(record)) || 0);
                  const short = (num(record.netAmount) || 0) < 0;
                  const mayPay = canDisburse && record.status === 'PENDING' && !inCedis(record);
                  const hand = paidByHand(record);
                  const stands = STATUS[record.status] || { tone: 'neutral', label: record.status || 'Unknown' };
                  return (
                    <Line key={record.id} onOpen={() => setSelectedRecord(record)}>
                      <Who name={name} detail={[record.employee?.title || roleWords(record.employee?.role), PAY_TYPE_WORDS[record.payrollType] || record.payrollType || 'Salary'].filter(Boolean).join(' · ')}
                        onOpen={() => setSelectedRecord(record)} openLabel={`View breakdown for ${name}`} />
                      <Pair figure main={<span style={short ? { color: 'var(--stop)' } : undefined}>{payFigure(record.pay, 'net', record.netAmount, rate)}</span>} />
                      <Pair figure wide main={payFigure(record.pay, 'gross', record.grossAmount, rate)}
                        sub={taken ? `less ${inCedis(record) ? fmtGhs(taken) : usdc(taken)}${ewaTaken > 0 || inCedis(record) ? ' taken early' : ''}` : 'nothing taken off'} />
                      <Pair main={<Stands tone={stands.tone} mark={stands.mark}>{stands.label}</Stands>} sub={record.failureReason || (hand ? `by you, ${howWords(hand)}` : null)} />
                      <Says>
                        {canMark && canBeMarked(record) && <Do icon={CheckCircle2} label={`Mark ${name} as paid`} onClick={() => setMarking([record])}>Mark as paid</Do>}
                        {mayPay && <Do icon={Banknote} label={`Disburse to ${name}`} disabled={disbursingId === record.id} onClick={() => handleDisburseSingle(record.id)}>Disburse</Do>}
                      </Says>
                    </Line>
                  );
                })}
              </Rows>
            )}
          </section>
        </>
      ) : (
        <>
          <div className="i-stat-row">
            <StatCard label="Earned so far" icon={TrendingUp} value={usdc(ewaSummary?.totalAccrued)}
              hint={ewaSummary ? `${ewaSummary.totalEmployees} active ${ewaSummary.totalEmployees === 1 ? 'person' : 'people'}` : undefined}
              loading={ewaSummaryQuery.isLoading} failed={ewaSummaryQuery.isError} testId="ewa-accrued" />
            <StatCard label="Taken early" icon={ArrowUpCircle} value={usdc(ewaSummary?.totalWithdrawn)}
              loading={ewaSummaryQuery.isLoading} failed={ewaSummaryQuery.isError} testId="ewa-withdrawn" />
            <StatCard label="Still to be earned out" icon={Wallet} value={usdc(ewaSummary?.totalOutstanding)}
              hint="Earned, less what was taken early"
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
              <Rows name="Early wage access" testId="ewa-registry" dots={false} head={['Employee', 'Can take now', 'Earned', '']}>
                {registry.map((emp) => {
                  const name = personName(emp);
                  const eligible = (num(emp.available) || 0) >= 1;
                  return (
                    <Line key={emp.id} quiet={!eligible} onOpen={() => handleSelectEmployeeEwa(emp)}>
                      <Who name={name} detail={eligible ? null : 'Nothing to take'} />
                      <Pair figure main={usdc(emp.available)} />
                      <Pair figure main={num(emp.accruedGhs) !== null ? fmtGhs(emp.accruedGhs) : usdc(emp.accrued)} sub={num(emp.withdrawn) ? `${usdc(emp.withdrawn)} taken early` : 'nothing taken early'} />
                      <Says><Do label={`Early wages for ${name}`} onClick={() => handleSelectEmployeeEwa(emp)}>Manage</Do></Says>
                    </Line>
                  );
                })}
              </Rows>
            )}
          </section>
        </>
      )}

      {/* Breakdown */}
      <Dialog open={!!selectedRecord} onClose={() => setSelectedRecord(null)} title="Payroll breakdown" width={480}>
        {selectedRecord && <Breakdown record={selectedRecord} onClose={() => setSelectedRecord(null)}
          onNotPaid={canMark && paidByHand(selectedRecord) ? () => notPaidMutation.mutate(selectedRecord) : null} busy={notPaidMutation.isPending} />}
      </Dialog>

      {/* Paid by the business itself: one question */}
      <Dialog open={marking.length > 0} onClose={() => { if (!markMutation.isPending) setMarking([]); }} title="How did you pay?" width={400}>
        {marking.length > 0 && (
          <div className="i-stack" style={{ gap: 16 }} data-testid="how-paid">
            <p>{marking.length === 1 ? personName(marking[0].employee?.user) : `${marking.length} people`}, <strong className="i-num">{fmtGhs(cediSum(marking.map((r) => r.pay.net)))}</strong> for {periodLabel}.</p>
            <div style={{ display: 'grid', gap: 8 }}>
              {HOW_PAID.map(({ how, label }) => (
                <Button key={how} disabled={markMutation.isPending} busy={markMutation.isPending && markMutation.variables?.how === how} onClick={() => markMutation.mutate({ how })}>{label}</Button>
              ))}
            </div>
            <p className="i-small">They are told, and it goes into your books. Azaman does not send money.</p>
          </div>
        )}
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
                    An earlier request for this employee received no answer. Its original request ID is preserved: retrying the same amount reuses it, so the backend replays the committed withdrawal and cannot pay twice. The request cannot be discarded — it stays preserved until Azaman gives an authoritative answer.
                  </p>
                  <p>
                    If the retry cannot reach Azaman, check this person&rsquo;s early wage history for the committed withdrawal and contact support for manual reconciliation.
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

function Breakdown({ record, onClose, onNotPaid, busy }) {
  const { rate } = useCediRate();
  const usdc = (v) => usdcAt(v, rate);
  const name = personName(record.employee?.user);
  const bonus = num(record.bonusAmount) || 0;
  const tips = num(record.tipsAmount) || 0;
  const totalDeductions = deductionsOf(record);
  const hand = paidByHand(record);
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

      {record.paidAt && <p className="i-small" style={{ textAlign: 'right' }}>Paid on {dateOnly(record.paidAt)}{hand ? ` by you, ${howWords(hand)}` : ''}</p>}
      {record.failureReason && (
        <div className="i-banner i-banner--stop">
          <AlertTriangle size={18} strokeWidth={1.75} aria-hidden />
          <div className="i-banner__body">
            <span className="i-banner__title">{record.status === 'FAILED' ? 'Disbursement failed' : 'Not fully paid'}:</span> {record.failureReason}
          </div>
        </div>
      )}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        {onNotPaid && <Button variant="ghost" busy={busy} onClick={onNotPaid}>Not paid after all</Button>}
        <Button onClick={onClose}>Close</Button>
      </div>
    </div>
  );
}

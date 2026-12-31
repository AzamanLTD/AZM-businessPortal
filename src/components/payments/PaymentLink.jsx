// From a bill to the payment made for it outside Azaman. Drawn only when the
// server has one to show this person; a page never says "no payment" by itself.
import { useQueries, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';

import { useAuth } from '@/lib/AuthContext';
import { cedis, customerOf, directPayments, isNotForMe, latestOf, moment, paymentPath, stateOf } from '@/lib/directPayments';
import { qk } from '@/lib/queryKeys';
import { Tag } from '@/components/instrument';
import './payments.css';

const ONCE = { staleTime: 30_000, retry: false, placeholderData: () => undefined };
const PAGE = 30;

/** The business to ask for, or null for an admin looking in, who is refused. */
function useBusinessId() {
  const { bizProfile, isAdminView } = useAuth() || {};
  return isAdminView ? null : bizProfile?.id || null;
}
const sumOf = (payment) => (payment.state === 'REFUND' && payment.refund ? payment.refund.amount : latestOf(payment)?.amount ?? payment.amount);

/** A payment as one line on a bill's page. `who`: whose part of the bill it is. */
function Line({ payment, who, style }) {
  const state = stateOf(payment);
  const latest = latestOf(payment);
  return (
    <div className="pay-line" style={style} data-testid={`payment-line-${payment.id}`}>
      <Tag tone={state.tone} mark={state.mark}>{state.label}</Tag>
      <span className="pay-line__text">{who && `${who} · `}{payment.state === 'WAITING' || payment.state === 'PROBLEM' ? 'Reported amount' : 'Amount'} <strong className="i-num">{cedis(sumOf(payment))}</strong>{latest && `, proof sent ${moment(latest.sentAt)}`}</span>
      <Link className="pay-chip" to={paymentPath(payment.kind, payment.id)} aria-label={who ? `Open the payment of ${who}` : undefined}>{payment.state === 'WAITING' ? 'Check this payment' : 'Open the payment'}</Link>
    </div>
  );
}

/** The payment of a single bill, on that bill's page. */
export function PaymentLine({ kind, id, style }) {
  const businessId = useBusinessId();
  const { data: payment } = useQuery({
    queryKey: qk.payments.one(businessId, kind, id), queryFn: () => directPayments.one(kind, id), enabled: Boolean(businessId && id), ...ONCE,
    refetchInterval: (query) => (isNotForMe(query.state.error) ? false : 60_000),
  });
  if (!payment || (!payment.attempts?.length && !payment.direct && !payment.refund)) return null;
  return <Line payment={payment} style={style} />;
}

/** The payments of the bills in a list, asked for together: a function from a bill's id to its payment, or null. */
export function usePaymentsOf(kind, ids) {
  const businessId = useBusinessId();
  const wanted = [...new Set(ids)].sort();
  const parts = [];
  for (let i = 0; i < wanted.length; i += PAGE) parts.push(wanted.slice(i, i + PAGE));
  const asked = useQueries({
    queries: parts.map((part) => ({
      queryKey: qk.payments.list(businessId, { kind, ids: part }), queryFn: () => directPayments.ofBills(businessId, kind, part), enabled: Boolean(businessId), ...ONCE,
    })),
  });
  const found = new Map(asked.flatMap((q) => q.data?.payments || []).map((payment) => [payment.id, payment]));
  return (id) => found.get(id) || null;
}

/** The same in a row of a list. `whose` names the row for a screen reader. */
export function PaymentChip({ payment, whose }) {
  if (!payment) return null;
  const words = payment.state === 'WAITING' ? 'Check payment' : `Payment: ${stateOf(payment).label.toLowerCase()}`;
  return <Link className="pay-chip" to={paymentPath(payment.kind, payment.id)} aria-label={whose ? `${words}, ${whose}` : undefined}>{words}</Link>;
}

/** The payments of a table's bill: one, or one for each person's part. */
export function TablePayments({ tab }) {
  const shares = tab.sharedBill?.shares || [];
  const paymentOf = usePaymentsOf('TABLE_SHARE', shares.map((share) => share.id));
  if (!shares.length) return <PaymentLine kind="TABLE" id={tab.id} />;
  return shares.map((share) => paymentOf(share.id)).filter(Boolean).map((payment) => <Line key={payment.id} payment={payment} who={customerOf(payment)} />);
}

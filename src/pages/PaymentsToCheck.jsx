/**
 * Payments to check: every payment a customer made to the business directly,
 * whatever the bill was, and the business's answer to it.
 *
 * The server (AZM-backend routes/outsidePaymentRoutes.js) decides who sees which
 * payment: the owner, staff with the right for that kind of bill, and staff the
 * owner named for a branch. So the page asks, and says so when the answer is no.
 * An answer is on screen only once the server has it.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { CheckCircle2, ChevronLeft, Lock, Receipt } from '@/components/icons';

import { useAuth } from '@/lib/AuthContext';
import { usePermission } from '@/hooks/usePermission';
import { businessTypeOf } from '@/lib/capabilities';
import { locate, resolveNav } from '@/lib/nav';
import {
  answeredBy, cedis, compare, customerOf, directPayments, isNotForMe, isOutOfDate, keyOf, kindFromSlug, latestOf, moment, paymentPath, refreshBills, stateOf, titleOf,
  usePaymentCounts,
} from '@/lib/directPayments';
import { qk } from '@/lib/queryKeys';
import { toast } from '@/lib/toast';
import { Avatar, Button, Card, Empty, Failed, PageHead, Skel, Tabs, Tag } from '@/components/instrument';
import PaymentAnswer from '@/components/payments/PaymentAnswer';
import PaymentDetail from '@/components/payments/PaymentDetail';
import '@/components/payments/payments.css';

const TABS = [{ value: 'WAITING', label: 'To check' }, { value: 'REFUND', label: 'Money back' }, { value: 'ANSWERED', label: 'Answered' }];
const NOTHING = {
  WAITING: ['Nothing to check', 'When a customer pays you directly and sends proof, it waits here for your answer.'],
  REFUND: ['No money has to go back', 'When you have to send money back to a customer, it stays here until they have it.'],
  ANSWERED: ['Nothing answered yet', 'Payments you have answered are kept here.'],
};
const LEDE = 'Customers pay you directly and send proof. Look in your own account, then answer.';

/** A payment as a line of the list. */
function Item({ payment, chosen }) {
  const latest = latestOf(payment);
  const waits = payment.state === 'WAITING';
  // While it waits, what matters is whether the amount is right; afterwards, what became of it.
  const off = waits && latest ? compare(latest.amount, latest.due) : null;
  const state = !waits ? stateOf(payment) : off && off.side !== 'SAME' ? { label: `${off.by} ${off.side === 'LESS' ? 'less' : 'more'}`, tone: 'stop' } : null;
  const name = customerOf(payment);
  return (
    <li>
      <Link to={paymentPath(payment.kind, payment.id)} className="pay-item" aria-current={chosen ? 'true' : undefined} data-testid={`payment-${payment.id}`}>
        <Avatar squircle size={40} name={name} src={payment.customer?.profilePictureUrl} />
        <span style={{ minWidth: 0 }}>
          <span className="pay-item__who">{name}</span>
          <span className="pay-item__what">{titleOf(payment)}{payment.reference && <> · <span className="pay-item__ref">{payment.reference}</span></>}</span>
          <span className="pay-item__what">{moment(latest?.sentAt || payment.updatedAt)}{latest && (latest.pictures?.length ? ', with a picture' : ', without a picture')}</span>
        </span>
        <span className="pay-item__end">
          <span className="pay-item__sum">{cedis(payment.refund && payment.state === 'REFUND' ? payment.refund.amount : latest?.amount ?? payment.amount)}</span>
          {state && <Tag tone={state.tone} mark={state.mark}>{state.label}</Tag>}
        </span>
      </Link>
    </li>
  );
}

export default function PaymentsToCheck() {
  const { bizProfile, isAdminView } = useAuth() || {};
  const head = <PageHead title="Payments to check" lede={LEDE} />;
  if (isAdminView) return <div>{head}<Card><Empty icon={Lock} title="Only the business answers here" body="An admin looking in cannot say whether money reached the shop." /></Card></div>;
  if (!bizProfile?.id) return <div>{head}<Skel h={360} /></div>;
  return <Payments key={bizProfile.id} businessId={bizProfile.id} />;
}

function Payments({ businessId }) {
  const { kind: slug, id: chosenId } = useParams();
  const { bizProfile, user, isOwner } = useAuth() || {};
  const { hasPermission } = usePermission();
  const navigate = useNavigate();
  const qc = useQueryClient();
  // /payments?show=back: straight to what has to go back (a trip was cancelled).
  const [params] = useSearchParams();
  const back = params.get('show') === 'back';
  const [tab, setTab] = useState(back ? 'REFUND' : 'WAITING');
  useEffect(() => { if (back) setTab('REFUND'); }, [back]);
  const [newest, setNewest] = useState(false);
  const [asking, setAsking] = useState(null);       // which answer is being given
  const [said, setSaid] = useState({ key: null, notice: null, done: false, error: null });
  const right = useRef(null);

  const counts = usePaymentCounts(businessId);
  const sort = tab === 'WAITING' && !newest ? 'waiting' : 'newest';
  const list = useInfiniteQuery({
    queryKey: qk.payments.list(businessId, { status: tab, sort }),
    queryFn: ({ pageParam }) => directPayments.list(businessId, { status: tab, sort, page: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => (last.more ? pages.length : undefined),
    refetchInterval: 60_000, retry: (n, error) => !isNotForMe(error) && n < 1, placeholderData: () => undefined,
  });
  const rows = useMemo(() => {
    const seen = new Set();
    return (list.data?.pages || []).flatMap((page) => page.payments).filter((p) => !seen.has(keyOf(p)) && seen.add(keyOf(p)));
  }, [list.data]);

  // Which payment is open: the address, else the first of the list. That one is
  // held on to, so an answered payment does not jump away under the reader's eyes.
  const [held, setHeld] = useState(null);
  const kind = slug ? kindFromSlug(slug) : null;
  const address = kind && chosenId ? `${kind}:${chosenId}` : null;
  useEffect(() => { if (!address && !held && rows[0]) setHeld({ tab, kind: rows[0].kind, id: rows[0].id }); }, [address, held, rows, tab]);
  const at = address ? { kind, id: chosenId } : held?.tab === tab ? held : null;
  const key = at ? `${at.kind}:${at.id}` : null;
  const row = rows.find((p) => keyOf(p) === key);

  const one = useQuery({
    queryKey: at ? qk.payments.one(businessId, at.kind, at.id) : ['direct-payments', businessId, 'one', 'none'],
    queryFn: () => directPayments.one(at.kind, at.id),
    enabled: Boolean(at), refetchInterval: 60_000, retry: (n, error) => !isNotForMe(error) && n < 1, placeholderData: () => undefined,
  });
  const payment = one.data || row || null;
  useEffect(() => { setAsking(null); setSaid({ key, notice: null, done: false, error: null }); }, [key]);
  // Opened by hand: a screen reader and the keyboard go on from the payment's name.
  const ready = Boolean(payment);
  useEffect(() => { if (address && ready) right.current?.querySelector('[data-pay-name]')?.focus({ preventScroll: true }); }, [address, ready]);

  const settle = useCallback((next) => {
    if (next) qc.setQueryData(qk.payments.one(businessId, next.kind, next.id), next);
    qc.invalidateQueries({ queryKey: qk.payments.all(businessId) });
    refreshBills(qc);
  }, [qc, businessId]);

  const answer = useMutation({
    mutationFn: ({ what, body, on }) => (what === 'GIVE_BACK' ? directPayments.gaveBack : directPayments.answer)(on.kind, on.id, { version: on.version, ...body }),
    onSuccess: (result, { what, body, on }) => {
      settle(result.payment);
      setAsking(null);
      if (result.already && what !== 'GIVE_BACK') {
        setSaid({ key: keyOf(on), notice: answeredBy(result.payment, user?.id, moment), done: true, error: null });
        return;
      }
      setSaid({ key: keyOf(on), notice: null, done: true, error: null });
      const who = customerOf(on);
      toast.go(what === 'GIVE_BACK' ? 'Written down' : body.type === 'PROBLEM' ? 'The customer is told' : body.then === 'REFUND' ? 'Written down: this money goes back' : 'The money came',
        { description: what === 'GIVE_BACK' ? `${who} is asked whether it arrived.` : body.type === 'PROBLEM' ? `${who} can read what was wrong and answer.` : `${who} is told.` });
    },
    onError: async (error, { on }) => {
      if (error?.statusCode && !isOutOfDate(error) && error.statusCode < 500) {
        setSaid({ key: keyOf(on), notice: null, done: false, error: error.message });
        return;
      }
      // Somebody else was faster, or no answer came back: read how it stands now.
      setAsking(null);
      let now = null;
      try { now = await directPayments.one(on.kind, on.id); } catch { /* said below */ }
      settle(now);
      const changed = now && now.version !== on.version;
      setSaid({
        key: keyOf(on), error: null, done: Boolean(changed && now.state !== 'WAITING'),
        notice: changed ? answeredBy(now, user?.id, moment)
          : isOutOfDate(error) ? error.message : 'We could not confirm that your answer was saved. Read how the payment stands, then answer again if it still waits.',
      });
    },
  });

  const mayOpen = useMemo(() => {
    const nav = resolveNav({ businessType: businessTypeOf(bizProfile), hasPermission, isOwner });
    return (to) => Boolean(locate(nav, to));
  }, [bizProfile, hasPermission, isOwner]);

  if (list.isError && isNotForMe(list.error) && !address) {
    return (
      <div data-testid="payments-to-check">
        <PageHead title="Payments to check" lede={LEDE} />
        <Card><Empty icon={Lock} title="Not open to you" body="Payments are checked by the owner, and by the staff the owner has named for it. Ask the owner if this should be you." /></Card>
      </div>
    );
  }

  const waiting = counts.data?.waiting;
  const following = tab === 'WAITING' ? rows.find((p) => keyOf(p) !== key) : null;
  const count = { WAITING: waiting, REFUND: counts.data?.refundsOwed };
  const go = (value) => { setTab(value); setHeld(null); if (address || back) navigate('/payments'); };
  const mine = said.key === key ? said : {};

  return (
    <div className="pay" data-open={address ? '' : undefined} data-testid="payments-to-check">
      <PageHead title="Payments to check" lede={LEDE}>
        <Tabs label="Which payments" value={tab} onValueChange={go} options={TABS.map((t) => ({ ...t, count: count[t.value] }))} />
      </PageHead>
      <div className="pay-split" data-open={address ? '' : undefined}>
        <Card flush className="pay-list">
          <div className="pay-list__note">
            <span className="i-small" role="status">
              {tab === 'WAITING' ? (waiting === undefined ? 'Waiting for your answer' : waiting === 1 ? '1 waits for your answer' : `${waiting} wait for your answer`) : tab === 'REFUND' ? 'Money that goes back' : 'Newest first'}
            </span>
            {tab === 'WAITING' && <Button variant="ghost" style={{ minHeight: 48 }} onClick={() => { setNewest(!newest); setHeld(null); }}>{newest ? 'Newest first' : 'Longest waiting first'}</Button>}
          </div>
          {list.isError && !rows.length ? <Failed testId="payments-failed" onRetry={list.refetch} />
            : list.isPending ? <div style={{ display: 'grid', gap: 12, padding: 16 }}><Skel h={56} /><Skel h={56} /><Skel h={56} /></div>
              : !rows.length ? <Empty icon={tab === 'WAITING' ? CheckCircle2 : Receipt} title={NOTHING[tab][0]} body={NOTHING[tab][1]} />
                : <ul aria-label={TABS.find((t) => t.value === tab).label}>{rows.map((p) => <Item key={keyOf(p)} payment={p} chosen={keyOf(p) === key} />)}</ul>}
          {list.isError && rows.length > 0 && <Failed inline title="This list could not be brought up to date." onRetry={list.refetch} />}
          {list.hasNextPage && <div style={{ padding: 12, display: 'grid' }}><Button style={{ minHeight: 48 }} busy={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>Show more</Button></div>}
        </Card>

        <div className="pay-one" ref={right}>
          <Link to="/payments" className="i-btn i-btn--ghost pay-back" style={{ minHeight: 48, justifySelf: 'start' }}><ChevronLeft size={16} strokeWidth={1.75} aria-hidden /> All payments</Link>
          {payment ? (
            <PaymentDetail
              key={key} businessId={businessId} payment={payment} whole={Boolean(one.data)} mayOpen={mayOpen}
              notice={mine.notice || (one.isError && row ? 'This payment could not be brought up to date, so it cannot be answered now.' : null)}
              onAnswer={(what) => { setSaid({ key, notice: null, done: false, error: null }); setAsking(what); }}
              after={mine.done && following ? (
                <div className="pay-answer">
                  <Button variant="primary" onClick={() => (address ? navigate(paymentPath(following.kind, following.id)) : setHeld({ tab, kind: following.kind, id: following.id }))}>
                    Next to check: {customerOf(following)}, {cedis(latestOf(following)?.amount ?? following.amount)}
                  </Button>
                </div>
              ) : null}
            />
          ) : slug && !kind ? <Card><Empty icon={Receipt} title="There is no payment at this address" /></Card>
            : one.isError ? (
              <Card>{isNotForMe(one.error)
                ? <Empty icon={Lock} title="This payment is not open to you" body="It is not there, or somebody else at the business checks it." />
                : <Failed testId="payment-failed" onRetry={one.refetch} />}</Card>
            ) : at ? <Skel h={420} /> : null}
        </div>
      </div>
      {payment && one.data && <PaymentAnswer what={asking} payment={one.data} busy={answer.isPending} error={mine.error} onClose={() => setAsking(null)}
        onSend={(what, body) => answer.mutate({ what, body, on: one.data })} />}
    </div>
  );
}

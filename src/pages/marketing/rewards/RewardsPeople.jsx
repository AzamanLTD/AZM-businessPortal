// The vouchers the business has given out (with a way to cancel one) and a
// plain list of its customers by username. Nobody is ranked here, no order
// volume or spend is shown, and no figure is added up.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Ban, Ticket } from '@/components/icons';
import { Button, Card, CardBody, CardHead, Dialog, Empty, Segmented, Select, Skel, Tag, Textarea, Failed } from '@/components/instrument';
import { Problem } from '@/components/growth/Problem';
import { storeRewardsApi } from '@/lib/storeRewardsApi';
import { GRANT_STATUS, RIGHTS, canRevoke, isNotInstalled, rewardPhrase } from '@/lib/storeRewardsModel';
import { formatDateOnly, ghs } from '@/lib/growthShared';
import { rewardsKey, useWrite } from './useWrite';
import { NotYet } from './NotYet';

const STEP = 50;

function RevokeDialog({ grant, bizId, onClose }) {
  const [reason, setReason] = useState('');
  const [local, setLocal] = useState(null);
  const write = useWrite({
    bizId, run: (why) => storeRewardsApi.revokeGrant(bizId, grant.id, why), done: 'Voucher cancelled',
    fallback: 'The voucher could not be cancelled.', onDone: onClose,
  });
  const submit = (e) => {
    e.preventDefault();
    const why = reason.trim();
    if (!why || why.length > 300) { setLocal('Give a reason of up to 300 characters.'); return; }
    setLocal(null);
    write.mutate(why);
  };
  const problem = local || write.problem;
  return (
    <Dialog open onClose={onClose} title="Cancel this voucher" width={480}>
      <form onSubmit={submit} style={{ display: 'grid', gap: 12 }} data-testid="revoke-form">
        <p className="i-small" style={{ margin: 0 }}>
          {grant.customer?.username || 'The customer'} will no longer be able to use {grant.reward?.title || 'this voucher'}. A voucher that was already used cannot be cancelled.
        </p>
        <Textarea label="Why" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} rows={3} />
        {problem && <Failed inline title={problem} testId="revoke-problem" />}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button type="button" variant="ghost" onClick={onClose}>Keep it</Button>
          <Button type="submit" variant="danger" busy={write.isPending}>Cancel the voucher</Button>
        </div>
      </form>
    </Dialog>
  );
}

function when(g) {
  if (g.status === 'REDEEMED') return `Used ${formatDateOnly(g.redeemedAt)}`;
  if (g.status === 'REVOKED') return `Cancelled ${formatDateOnly(g.revokedAt)}`;
  if (g.status === 'EXPIRED') return `Expired ${formatDateOnly(g.expiresAt)}`;
  const left = Number.isInteger(g.daysLeft) ? ` (${g.daysLeft} ${g.daysLeft === 1 ? 'day' : 'days'} left)` : '';
  return `Valid until ${formatDateOnly(g.expiresAt)}${left}`;
}

export function Vouchers({ bizId, mayManage }) {
  const [status, setStatus] = useState('');
  const [limit, setLimit] = useState(STEP);
  const [revoking, setRevoking] = useState(null);
  const q = useQuery({
    queryKey: rewardsKey(bizId, 'grants', status, limit), queryFn: () => storeRewardsApi.grants(bizId, { status, limit }), retry: false,
  });
  if (isNotInstalled(q.error)) return <NotYet />;
  const rows = q.data?.grants || [];
  return (
    <Card>
      <CardHead>
        <div style={{ minWidth: 0 }}>
          <h2 className="i-h3">Vouchers</h2>
          <p className="i-small" style={{ margin: '2px 0 0' }}>What customers have earned here, newest first.</p>
        </div>
        <Select aria-label="Show vouchers that are" value={status} onChange={(e) => { setStatus(e.target.value); setLimit(STEP); }}
          options={[{ value: '', label: 'All' }, ...Object.entries(GRANT_STATUS).map(([value, s]) => ({ value, label: s.label }))]} style={{ width: 160 }} />
      </CardHead>
      <CardBody>
        {q.isLoading && <Skel h={120} />}
        {q.isError && <Problem error={q.error} what="the vouchers" right={RIGHTS.view} onRetry={() => q.refetch()} testId="grants-problem" />}
        {q.isSuccess && !rows.length && <Empty icon={Ticket} title={status ? 'No vouchers like this' : 'No vouchers yet'} body="A voucher appears here when a customer earns one." />}
        {q.isSuccess && rows.length > 0 && (
          <ul className="rw-list" data-testid="grants-list">
            {rows.map((g) => {
              const tone = GRANT_STATUS[g.status] || { label: g.status || '—', tone: 'neutral' };
              return (
                <li className="rw-row" key={g.id} data-testid="grant-row">
                  <span className="rw-row__mark" aria-hidden><Ticket size={18} strokeWidth={1.75} /></span>
                  <div style={{ minWidth: 0 }}>
                    <div className="rw-row__title">{g.reward?.title || '—'}</div>
                    <p className="rw-row__line">{g.customer?.username || '—'} · {g.reward ? rewardPhrase(g.reward) : '—'}</p>
                    <p className="rw-row__meta">{when(g)}{g.status === 'REDEEMED' ? ` · discount ${g.discountCedi === null || g.discountCedi === undefined ? '—' : ghs(g.discountCedi)}` : ''}</p>
                  </div>
                  <div className="rw-row__actions">
                    <Tag tone={tone.tone} mark={tone.mark}>{tone.label}</Tag>
                    {mayManage && canRevoke(g) && <Button size="sm" variant="ghost" icon={Ban} onClick={() => setRevoking(g)}>Cancel voucher</Button>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {q.isSuccess && rows.length >= limit && limit < 200 && (
          <div style={{ marginTop: 14 }}><Button variant="ghost" onClick={() => setLimit((n) => n + STEP)}>Show more</Button></div>
        )}
      </CardBody>
      {revoking && <RevokeDialog grant={revoking} bizId={bizId} onClose={() => setRevoking(null)} />}
    </Card>
  );
}

const SORTS = [{ value: 'recent', label: 'Newest first' }, { value: 'name', label: 'By name' }];

export function Customers({ bizId }) {
  const [sort, setSort] = useState('recent');
  const [limit, setLimit] = useState(STEP);
  const q = useQuery({
    queryKey: rewardsKey(bizId, 'customers', sort, limit), queryFn: () => storeRewardsApi.customers(bizId, { sort, limit }), retry: false,
  });
  if (isNotInstalled(q.error)) return <NotYet />;
  const rows = q.data?.customers || [];
  return (
    <Card>
      <CardHead>
        <div style={{ minWidth: 0 }}>
          <h2 className="i-h3">Customers</h2>
          <p className="i-small" style={{ margin: '2px 0 0' }}>People who have ordered here. A plain list: nobody is ranked.</p>
        </div>
        <Segmented value={sort} onValueChange={(v) => { setSort(v); setLimit(STEP); }} options={SORTS} label="Order the list" />
      </CardHead>
      <CardBody>
        {q.isLoading && <Skel h={120} />}
        {q.isError && <Problem error={q.error} what="the customers" right={RIGHTS.view} onRetry={() => q.refetch()} testId="customers-problem" />}
        {q.isSuccess && !rows.length && <Empty title="No customers yet" body="Customers appear here once they have a paid order." />}
        {q.isSuccess && rows.length > 0 && (
          <ul className="rw-list" data-testid="customers-list">
            {rows.map((c) => (
              <li className="rw-row" key={c.userId} data-testid="customer-row">
                <span className="rw-avatar" aria-hidden>{(c.username?.[0] || '?').toUpperCase()}</span>
                <div style={{ minWidth: 0 }}>
                  <div className="rw-row__title">{c.username || '—'}</div>
                  <p className="rw-row__meta">Last order {formatDateOnly(c.lastOrderAt)}</p>
                </div>
                <div className="rw-row__actions">
                  <Tag tone={c.vouchersHeld > 0 ? 'go' : 'neutral'}>{Number.isInteger(c.vouchersHeld) ? (c.vouchersHeld > 0 ? `${c.vouchersHeld} ${c.vouchersHeld === 1 ? 'voucher' : 'vouchers'} held` : 'No voucher held') : '—'}</Tag>
                </div>
              </li>
            ))}
          </ul>
        )}
        {q.isSuccess && rows.length >= limit && limit < 200 && (
          <div style={{ marginTop: 14 }}><Button variant="ghost" onClick={() => setLimit((n) => n + STEP)}>Show more</Button></div>
        )}
      </CardBody>
    </Card>
  );
}

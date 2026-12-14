// The till: staff type the code a customer shows in the app, and the server
// says what happened. Nothing is shown as used before the server answers; a
// retry after a dropped connection carries the same key, so one voucher is
// never used twice.
import { useRef, useState } from 'react';
import { Check, QrCode } from '@/components/icons';
import { Button, Card, CardBody, CardHead, Failed, Input, Tag } from '@/components/instrument';
import { storeRewardsApi } from '@/lib/storeRewardsApi';
import { RIGHTS, problemText, rewardPhrase } from '@/lib/storeRewardsModel';
import { ghs, formatDateOnly, statusOf } from '@/lib/growthShared';

const newKey = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `till-${Date.now()}-${Math.random().toString(36).slice(2)}`);

export default function RewardsTill({ bizId }) {
  const [code, setCode] = useState('');
  const [orderId, setOrderId] = useState('');
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState(null);
  const [problem, setProblem] = useState(null);
  const key = useRef(null);

  const edit = (setter) => (e) => { setter(e.target.value); key.current = null; setResult(null); setProblem(null); };

  const submit = async (e) => {
    e.preventDefault();
    const clean = code.replace(/[\s-]/g, '').toUpperCase();
    if (!clean) { setProblem('Type the code the customer shows.'); return; }
    if (!key.current) key.current = newKey();
    setPending(true); setProblem(null); setResult(null);
    try {
      const data = await storeRewardsApi.redeem(bizId, { code: clean, orderId: orderId.trim() }, key.current);
      setResult(data?.redemption || null);
      if (!data?.redemption) setProblem('The server answered without a result. Check the voucher list before trying again.');
      key.current = null;
    } catch (err) {
      // The server answered no: this attempt is over. A dropped connection (no
      // status) may have reached it, so the same key is kept for the retry.
      if (statusOf(err)) key.current = null;
      setProblem(problemText(err, { right: RIGHTS.redeem, fallback: 'The voucher could not be redeemed. Nothing was recorded here; try again.' }));
    } finally { setPending(false); }
  };

  const r = result;
  return (
    <Card>
      <CardHead>
        <div style={{ minWidth: 0 }}>
          <h2 className="i-h3">Till</h2>
          <p className="i-small" style={{ margin: '2px 0 0' }}>A customer shows a code in the app. Type it here; Azaman checks it and tells you what it is worth.</p>
        </div>
      </CardHead>
      <CardBody>
        <form className="rw-till" onSubmit={submit} data-testid="till-form">
          <Input label="Customer's code" className="rw-code" value={code} onChange={edit(setCode)} autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={20} placeholder="K7M2QX9P" />
          <Input label="Order (optional)" hint="Give the order's id and the server works out the discount on it" value={orderId} onChange={edit(setOrderId)} autoComplete="off" />
          <div><Button type="submit" variant="primary" icon={QrCode} busy={pending}>{pending ? 'Waiting for the server' : 'Redeem'}</Button></div>
          {problem && <Failed inline title={problem} testId="till-problem" />}
          {r && (
            <div className="rw-result" role="status" data-testid="till-result">
              <div><Tag tone={r.status === 'REDEEMED' ? 'go' : 'hold'}>{r.status === 'REDEEMED' ? 'Used' : `Server says: ${String(r.status || '—').toLowerCase()}`}</Tag></div>
              <div className="rw-result__title">{r.reward?.title || '—'}{r.reward ? ` (${rewardPhrase(r.reward)})` : ''}</div>
              <div className="i-small">For {r.customer?.username || '—'}{r.redeemedAt ? `, ${formatDateOnly(r.redeemedAt)}` : ''}</div>
              <div className="rw-result__figure" data-testid="till-discount">{r.discountCedi === null || r.discountCedi === undefined ? '—' : ghs(r.discountCedi)}</div>
              <div className="i-small">
                {r.discountCedi === null || r.discountCedi === undefined
                  ? 'No order was given, so the server did not work out a discount. Apply the reward by hand.'
                  : 'Discount to take off this order.'}
                {r.redeemedOrderId ? ` Attached to order ${r.redeemedOrderId}.` : ''}
              </div>
              {r.replayed && <div className="i-small" data-testid="till-replayed"><Check size={14} strokeWidth={1.75} /> This request was already recorded. This is the earlier result; nothing was used twice.</div>}
            </div>
          )}
        </form>
      </CardBody>
    </Card>
  );
}

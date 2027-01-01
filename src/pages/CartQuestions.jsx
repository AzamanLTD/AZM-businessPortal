import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Dialog, Input } from '@/components/instrument';
import { request } from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';
import { getBusinessType } from '@/lib/businessTypes';
import { fmtGhs } from '@/lib/cedi';
import { useRight } from '@/lib/restaurantModel';
import { fromPesewas, toPesewas } from '@/lib/storeRewardsModel';

// A retry must concern the same private conversation and the same agreement.
// The server stores the items as a snapshot. Key order in a variant object
// and line order are immaterial, but quantities and every selection matter.
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
}

function terms(cart) {
  const subtotal = toPesewas(cart?.subtotalGhs);
  const total = toPesewas(cart?.totalGhs);
  if (!Array.isArray(cart?.items) || !cart.items.length ||
      !cart.items.every(row => row?.productId && Number.isSafeInteger(row.quantity) &&
        row.quantity > 0 && toPesewas(row.unitGhs) != null) ||
      subtotal == null || total == null || total <= 0 || subtotal < total) return null;
  return JSON.stringify([cart.id, cart.messageId, cart.createdAt, cart.expiresAt,
    cart.subtotalGhs, cart.totalGhs, cart.items.map(row => JSON.stringify(canonical(row))).sort()]);
}

function canReviewAgain(result, original, previousRead) {
  const data = result?.data;
  if (!result?.isSuccess || result.fetchStatus !== 'idle' || !data?.read || data.read === previousRead ||
      data.scope !== original.scope || data.success !== true || data.canOffer !== true || !Array.isArray(data.carts)) return false;
  const { id, messageId } = original;
  const matches = data.carts.filter(cart => cart?.id === id || cart?.messageId === messageId);
  const [cart] = matches;
  return matches.length === 1 && cart.status === 'OPEN' && cart.offeredTotalGhs == null &&
    Date.parse(cart.expiresAt) > Date.now() && terms(cart) === original.revision;
}

export function useCartQuestions(businessId, userId, lastId) {
  const { user, bizProfile } = useAuth();
  const grant = useRight('marketing.promotions.manage');
  const queryKey = ['cart-questions', businessId, userId, user?.id, grant.can];
  const scope = JSON.stringify(queryKey);
  const readNumber = useRef(0);
  const enabled = Boolean(user?.id && businessId && userId && lastId) &&
    ['RETAIL', 'RESTAURANT'].includes(getBusinessType(bizProfile?.category));
  const query = useQuery({
    queryKey, enabled,
    queryFn: async () => ({
      ...await request('/api/direct-messages/cart-questions?' + new URLSearchParams({ businessId, userId })),
      scope, read: ++readNumber.current,
    }),
    gcTime: 0, retry: false, staleTime: 0,
    refetchOnWindowFocus: 'always',
  });
  // A new text should refresh this customer's carts without losing an
  // unfinished price in an open dialog.
  const seen = useRef({});
  const { refetch } = query;
  useEffect(() => {
    const previous = seen.current;
    seen.current = { businessId, userId, lastId };
    if (enabled && previous.businessId === businessId && previous.userId === userId &&
        previous.lastId && previous.lastId !== lastId) refetch();
  }, [enabled, businessId, userId, lastId, refetch]);
  const data = enabled && query.isSuccess && query.data?.success === true ? query.data : null;
  const carts = new Map();
  if (Array.isArray(data?.carts)) {
    for (const cart of data.carts) {
      // Associate a price with a server message, never with text in the chat.
      if (!cart?.id || !cart.messageId || !cart.items?.length || !Array.isArray(cart.items)) continue;
      carts.set(String(cart.messageId), cart);
    }
  }
  const mayOffer = data?.canOffer === true && grant.can && !grant.pending;
  const completed = mayOffer && Number.isSafeInteger(data.completedPurchases) && data.completedPurchases >= 0
    ? data.completedPurchases : null;
  return { carts, mayOffer, completed, businessId, userId, refetch, scope, read: data?.read };
}

const choices = (variants) => Object.values(variants || {}).flat().filter((v) => typeof v === 'string').join(', ');

export function CartQuestion({ cart, questions, name }) {
  const { businessId, userId, mayOffer, completed, scope } = questions;
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [price, setPrice] = useState('');
  const [checking, setChecking] = useState(false);
  const [feedback, setFeedback] = useState('');
  const busy = useRef(false);
  const attempted = useRef(null);
  const revision = terms(cart);
  const access = useRef(null);
  useLayoutEffect(() => {
    access.current = { scope, revision, mayOffer };
    setPrice('');
    setFeedback('');
    return () => { access.current = null; };
  }, [scope, revision, mayOffer]);
  const until = Date.parse(cart.expiresAt);
  const [expired, setExpired] = useState(() => !(until > Date.now()));
  useEffect(() => {
    setExpired(!(until > Date.now()));
    if (until > Date.now() && until - Date.now() < 2147483647) {
      const timer = setTimeout(() => setExpired(true), until - Date.now());
      return () => clearTimeout(timer);
    }
  }, [until]);
  const total = toPesewas(cart.totalGhs);
  const offer = toPesewas(price);
  const valid = total > 0 && offer > 0 && offer < total;
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['cart-questions', businessId, userId] });
    qc.invalidateQueries({ queryKey: ['chat-thread', userId, businessId] });
    qc.invalidateQueries({ queryKey: ['business-inbox', businessId] });
  };
  const send = useMutation({
    retry: false,
    mutationFn: async (body) => {
      const saved = await request('/api/direct-messages/cart-offer', { method: 'POST', body: JSON.stringify(body) });
      const receipt = saved?.cart;
      if (saved?.success !== true || receipt?.id !== cart.id || receipt.messageId !== cart.messageId ||
          receipt.status !== 'OFFERED' || receipt.offeredTotalGhs !== body.offeredTotalGhs ||
          terms(receipt) !== attempted.current?.revision) {
        throw new Error('The offer could not be confirmed.');
      }
      return receipt;
    },
    onSettled: () => { busy.current = false; refresh(); },
  });
  const current = cart.status === 'OPEN' && send.isSuccess ? send.data : cart;
  const status = current.status === 'USED' ? 'Used' : expired ? 'Expired' :
    ({ OPEN: 'Review cart', OFFERED: 'Offer sent', EXPIRED: 'Expired' })[current.status] || 'View cart';
  const canSend = mayOffer && !expired && current.status === 'OPEN' && current.offeredTotalGhs == null && Boolean(revision);
  function submit(event) {
    event.preventDefault();
    if (!valid || !canSend || busy.current || send.isPending || send.isError || !(until > Date.now())) return;
    busy.current = true;
    attempted.current = { ...access.current, id: cart.id, messageId: cart.messageId };
    setFeedback('');
    send.mutate({ businessId, userId, cartId: cart.id, offeredTotalGhs: fromPesewas(offer) });
  }
  async function checkConversation() {
    if (busy.current || !canSend || !send.isError) return;
    busy.current = true;
    setChecking(true);
    setFeedback('');
    const original = attempted.current;
    try {
      const result = await questions.refetch();
      if (original?.mayOffer && original.scope === access.current?.scope &&
          access.current.mayOffer && original.revision === access.current.revision &&
          canReviewAgain(result, original, questions.read)) {
        setPrice('');
        send.reset();
        setFeedback('The cart is still open. Review the items and enter the price again.');
        return;
      }
      setFeedback('The same open cart could not be verified. Check with the customer before offering a price.');
    } catch {
      setFeedback('Unable to check the conversation. Try again when connected.');
    } finally {
      busy.current = false;
      setChecking(false);
    }
  }
  return <>
    <Button style={{ marginTop: 6, minHeight: 48 }} onClick={() => setOpen(true)}>
      {status} · {fmtGhs(current.offeredTotalGhs ?? cart.totalGhs)}
    </Button>
    <Dialog open={open} onClose={() => { setOpen(false); setPrice(''); }} title={`Cart from ${name || 'customer'}`}>
      <form onSubmit={submit} style={{ display: 'grid', gap: 12, overflowWrap: 'anywhere' }}>
        {mayOffer && <p className="i-small" style={{ margin: 0 }}>Completed purchases here · {completed ?? '—'}</p>}
        {cart.items.map((item, index) => (
          <div key={index} style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
            <span>{item?.quantity ?? '—'} × {item?.name || '—'} {choices(item?.variants)}</span>
            <span className="i-num">{fmtGhs(item?.unitGhs)} each</span>
          </div>
        ))}
        <strong>Cart total · {fmtGhs(cart.totalGhs)}</strong>
        <span className="i-small">Items only. Delivery is separate. Offers expire 24 hours after the customer shares the cart.</span>
        {current.offeredTotalGhs != null && <span>Offered price · {fmtGhs(current.offeredTotalGhs)}</span>}
        {status !== 'Review cart' && <span role="status">{status}</span>}
        {canSend && feedback && <span role="status">{feedback}</span>}
        {canSend && (send.isError ? <div role="alert">
          The offer could not be confirmed. Check the conversation before trying again.
          <Button type="button" busy={checking} disabled={checking} onClick={checkConversation}>Check conversation</Button>
        </div> : <>
          <Input label="New cart price in cedis" inputMode="decimal" value={price} disabled={send.isPending}
            onChange={(e) => setPrice(e.target.value)} required
            hint={valid ? `Customer saves ${fmtGhs(fromPesewas(total - offer))}` : 'Enter a price above zero and below the current total.'} />
          <span className="i-small">Only for these items and quantities. Expires {new Date(until).toLocaleString('en-GB')}.</span>
          <Button type="submit" variant="primary" busy={send.isPending} disabled={!valid || send.isPending}>
            {valid ? `Offer ${fmtGhs(fromPesewas(offer))}` : 'Offer price'}
          </Button>
        </>)}
      </form>
    </Dialog>
  </>;
}

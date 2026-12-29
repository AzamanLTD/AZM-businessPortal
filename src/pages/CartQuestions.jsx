import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Dialog, Input } from '@/components/instrument';
import { request } from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';
import { getBusinessType } from '@/lib/businessTypes';
import { fmtGhs } from '@/lib/cedi';
import { useRight } from '@/lib/restaurantModel';
import { fromPesewas, toPesewas } from '@/lib/storeRewardsModel';

export function useCartQuestions(businessId, userId, lastId) {
  const { user, bizProfile } = useAuth();
  const grant = useRight('marketing.promotions.manage');
  const queryKey = ['cart-questions', businessId, userId, user?.id, grant.can];
  const enabled = Boolean(user?.id && businessId && userId && lastId) &&
    ['RETAIL', 'RESTAURANT'].includes(getBusinessType(bizProfile?.category));
  const query = useQuery({
    queryKey, enabled,
    queryFn: () => request('/api/direct-messages/cart-questions?' + new URLSearchParams({ businessId, userId })),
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
  return { carts, mayOffer, completed, businessId, userId, refetch };
}

const choices = (variants) => Object.values(variants || {}).flat().filter((v) => typeof v === 'string').join(', ');

export function CartQuestion({ cart, questions, name }) {
  const { businessId, userId, mayOffer, completed } = questions;
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [price, setPrice] = useState('');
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
    mutationFn: async (body) => {
      const saved = await request('/api/direct-messages/cart-offer', { method: 'POST', body: JSON.stringify(body) });
      const receipt = saved?.cart;
      if (saved?.success !== true || receipt?.id !== cart.id || receipt.messageId !== cart.messageId ||
          receipt.status !== 'OFFERED' || receipt.offeredTotalGhs !== body.offeredTotalGhs) {
        throw new Error('The offer could not be confirmed.');
      }
      return receipt;
    },
    onSettled: refresh,
  });
  const current = cart.status === 'OPEN' && send.isSuccess ? send.data : cart;
  const status = current.status === 'USED' ? 'Used' : expired ? 'Expired' :
    ({ OPEN: 'Review cart', OFFERED: 'Offer sent', EXPIRED: 'Expired' })[current.status] || 'View cart';
  const canSend = mayOffer && !expired && current.status === 'OPEN' && total > 0;
  function submit(event) {
    event.preventDefault();
    if (!valid || !canSend || send.isPending || send.isError || !(until > Date.now())) return;
    send.mutate({ businessId, userId, cartId: cart.id, offeredTotalGhs: fromPesewas(offer) });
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
        {canSend && (send.isError ? <div role="alert">
          The offer could not be confirmed. Check the conversation before trying again.
          <Button type="button" onClick={async () => {
            const result = await questions.refetch();
            if (result.isSuccess && result.data?.success === true) {
              setOpen(false);
              setPrice('');
              send.reset();
            }
          }}>Check conversation</Button>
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

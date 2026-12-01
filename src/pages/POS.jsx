/**
 * POS — Point of Sale (Section 2, Phase 2)
 * Touch-optimized, offline-aware, cash + AZM balance + split payments.
 *
 * The till fills its sheet: the items on the left (above, on a phone), the
 * cart on the right (below), so the total and the charge button never scroll
 * out of reach.
 */
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { products as productsApi } from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';
import { usePermission } from '@/hooks/usePermission';
import { request } from '@/lib/apiCore';
import { bookingOpsApi } from '@/lib/marketplaceApi';
import {
  checkoutIntentFingerprint, resolveIntentKey, estimateTax, taxRowLabel, receiptAmounts, isUnknownOutcome,
} from '@/lib/posCheckout';
import { fmtCedi, fmtDollar, toNumber } from '@/lib/commerceMoney';
import { dismissLegacySale, legacySales, posOutbox } from '@/lib/posOutbox';
import { toast } from '@/lib/toast';
import { safeImageUrl } from '@/lib/safeUrl';
import { Button, Tag, Dialog, Empty, Skel, Input } from '@/components/instrument';
import OwnerOnlyRefusal from '@/components/OwnerOnlyRefusal';
import {
  ShoppingCart, Plus, Minus, X, Trash2, Banknote, CheckCircle2, Printer, Search,
  WifiOff, Package, Utensils, Coffee, ShoppingBag, TagIcon, Ban, CloudOff, AlertTriangle,
} from 'lucide-react';

// The till sells for cash, in cedis. A product's cedi price is the server's
// `priceGhs` (null when none is set); `priceUsdc` is its dollar price and is
// never shown here as cedis. An item with no cedi price cannot be rung up.
const fmt = (n) => { const v = toNumber(n); return v === null ? '—' : fmtCedi(v); };
const cediPrice = (product) => toNumber(product?.priceGhs);
// GET /api/business-os/tax-presets: the rights the server reads it for.
const TAX_READ = ['invoices.view', 'invoices.manage', 'settings.manage'];
const CAT_ICONS = { food: Utensils, drink: Coffee, beverage: Coffee, retail: ShoppingBag, product: Package };
/** An amount in the currency it is in; one the server did not label is not called cedis or dollars. */
const moneyText = (n, currency) => {
  const v = toNumber(n);
  if (v === null) return '—';
  if (currency === 'GHS') return fmtCedi(v);
  if (currency === 'USDC') return fmtDollar(v);
  return `${v.toFixed(2)} (currency not stated)`;
};
const when = (ms) => new Date(ms).toLocaleString('en-GH', { dateStyle: 'medium', timeStyle: 'short' });
/** A server's word ('CASH', 'food_beverage') as a person reads it. */
const asWords = (s) => {
  const words = String(s || '').replace(/_/g, ' ').toLowerCase();
  if (words === 'food beverage') return 'Food and beverage';
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** A filter chip: a pill, the chosen one on the business's soft tint. Tall enough for a finger. */
const chip = (on) => ({
  display: 'inline-flex', alignItems: 'center', gap: 8, flex: 'none', height: 'var(--h-lg)', padding: '0 16px',
  borderRadius: 'var(--rp)', cursor: 'pointer', whiteSpace: 'nowrap', font: '500 14px/1 var(--font)',
  border: `1px solid ${on ? 'var(--accent-edge)' : 'var(--line-firm)'}`,
  background: on ? 'var(--accent-soft)' : 'var(--surface)', color: on ? 'var(--accent-ink)' : 'var(--text-2)',
  transition: 'background-color var(--t-hover) var(--ease), border-color var(--t-hover) var(--ease)',
});
const row = { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 };
const figure = { fontSize: 14, color: 'var(--text)', flex: 'none', whiteSpace: 'nowrap' };
const stepper = { width: 'var(--h-lg)', height: 'var(--h-lg)' };

function useOnlineStatus() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true); const off = () => setOnline(false);
    window.addEventListener('online', on); window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  return online;
}

export function ReceiptModal({ order, bizName, onClose }) {
  const now = new Date().toLocaleString('en-GH', { dateStyle: 'medium', timeStyle: 'short' });
  // The server's figures are in the server's currency; the lines are the till's cedi prices.
  const currency = order.amounts?.currency ?? null;
  const total = (n) => moneyText(n, currency);
  return (
    // A receipt stays until the cashier is done with it: a tap beside it does not close it.
    <Dialog open onClose={() => {}} width={400} label="Receipt">
      <div style={{ display: 'grid', gap: 16 }}>
        <div style={{ textAlign: 'center', paddingBottom: 14, borderBottom: '1px solid var(--line)' }}>
          <div className="i-h2">{bizName || 'AZM POS'}</div>
          <div className="i-small" style={{ marginTop: 4 }}>{now}</div>
        </div>
        <div style={{ display: 'grid', gap: 8 }}>
          {order.items.map((item, i) => (
            <div key={i} style={row}>
              <span className="i-text" style={{ minWidth: 0 }}><span className="i-num">{item.qty}×</span> {item.name}</span>
              <span className="i-num" style={{ ...figure, fontWeight: 500, flex: 'none' }}>{fmt(item.price * item.qty)}</span>
            </div>
          ))}
        </div>
        <div style={{ display: 'grid', gap: 8, paddingTop: 12, borderTop: '1px solid var(--line)' }}>
          {order.amounts?.subtotal != null && (
            <div style={row}><span className="i-muted">Subtotal</span><span className="i-num" style={figure}>{total(order.amounts.subtotal)}</span></div>
          )}
          {order.amounts?.tax != null && (
            <div style={row}><span className="i-muted">Tax</span><span className="i-num" style={figure}>{total(order.amounts.tax)}</span></div>
          )}
          <div style={row}>
            <span className="i-h3">Total</span>
            <span className="i-num" data-testid="receipt-total" style={{ fontSize: 20, fontWeight: 600, color: 'var(--text)' }}>{total(order.amounts?.total)}</span>
          </div>
          {currency !== 'GHS' && order.amounts?.authoritative && (
            <div data-testid="receipt-currency-note" className="i-small">
              {currency === 'USDC'
                ? 'The server recorded this sale in USDC. The lines above are the till’s cedi prices.'
                : 'The server did not say which currency it recorded this sale in.'}
            </div>
          )}
        </div>
        <div style={{ display: 'grid', gap: 8 }}>
          <div style={row}><span className="i-muted">Payment</span><span className="i-strong" style={{ fontWeight: 500 }}>{asWords(order.paymentMethod || 'cash')}</span></div>
          {!order.amounts?.authoritative && (
            <div style={row}>
              <span className="i-small" style={{ flex: 'none' }}>Offline sale</span>
              <span className="i-small" style={{ textAlign: 'right' }}>Totals are a local estimate, confirmed when the order syncs</span>
            </div>
          )}
          {order.cashGiven > 0 && order.amounts?.change != null && (
            <div style={{ ...row, padding: '12px 14px', borderRadius: 'var(--r4)', background: 'var(--surface-sunk)' }}>
              <span className="i-text">Change</span>
              <span className="i-num" style={{ fontSize: 20, fontWeight: 600, color: 'var(--text)' }}>{total(order.amounts.change)}</span>
            </div>
          )}
          {order.offline && (
            <div className="i-banner i-banner--hold">
              <WifiOff size={16} strokeWidth={1.75} />
              <div className="i-banner__body">Offline sale — will sync when connection restores</div>
            </div>
          )}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <Button size="lg" icon={Printer} onClick={() => window.print()} style={{ flex: 1 }}>Print</Button>
          <Button variant="primary" size="lg" icon={CheckCircle2} onClick={onClose} style={{ flex: 1 }}>Done</Button>
        </div>
      </div>
    </Dialog>
  );
}

function PaymentModal({ total, onClose, onConfirm, isLoading }) {
  const [method, setMethod] = useState('CASH');
  const [cashInput, setCashInput] = useState('');
  const [azmInput, setAzmInput] = useState('');
  const cashAmt = parseFloat(cashInput) || 0;
  const azmAmt = method === 'SPLIT' ? (parseFloat(azmInput) || 0) : (method === 'AZM' ? total : 0);
  const cashRequired = method === 'SPLIT' ? Math.max(0, total - azmAmt) : total;
  const change = (method === 'CASH' || method === 'SPLIT') ? Math.max(0, cashAmt - cashRequired) : 0;
  const canConfirm = method === 'AZM' || (method === 'CASH' && cashAmt >= total) || (method === 'SPLIT' && (cashAmt + azmAmt) >= total);
  // The server takes cash only: AZM is loyalty value, not money it can settle
  // a sale in, so "AZM Balance" and "Split" are refused every time
  // (services/businessOS/posOrderService.js). They are not offered.
  const METHODS = [
    { id: 'CASH', label: 'Cash', icon: Banknote },
  ];
  const amountField = { height: 'var(--h-xl)', fontSize: 20, fontWeight: 600 };
  return (
    <Dialog open onClose={onClose} title="Payment" width={440}>
      <div style={{ display: 'grid', gap: 20 }}>
        <div style={{ textAlign: 'center', padding: '12px 0', borderRadius: 'var(--r4)', background: 'var(--surface-sunk)' }}>
          <div className="i-small">Amount due</div>
          <div className="i-num" style={{ fontSize: 30, fontWeight: 600, lineHeight: 1.2, letterSpacing: '-0.02em', color: 'var(--text)', marginTop: 2 }}>{fmt(total)}</div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {METHODS.map((opt) => {
            const Icon = opt.icon;
            return (
              <button key={opt.id} type="button" onClick={() => setMethod(opt.id)} style={chip(method === opt.id)}>
                <Icon size={16} strokeWidth={1.75} />{opt.label}
              </button>
            );
          })}
        </div>
        {(method === 'CASH' || method === 'SPLIT') && (
          <div className="i-field">
            <label className="i-label" htmlFor="pos-cash-given">{method === 'SPLIT' ? 'Cash amount' : 'Cash given'}</label>
            <input id="pos-cash-given" className="i-input i-num" type="number" value={cashInput} onChange={e => setCashInput(e.target.value)}
              placeholder={cashRequired.toFixed(2)} style={amountField} />
            {change > 0 && (
              <div style={{ ...row, marginTop: 4, padding: '12px 14px', borderRadius: 'var(--r4)', background: 'var(--surface-sunk)' }}>
                <span className="i-text">Change</span>
                <span className="i-num" style={{ fontSize: 20, fontWeight: 600, color: 'var(--text)' }}>{fmt(change)}</span>
              </div>
            )}
          </div>
        )}
        {method === 'SPLIT' && (
          <div className="i-field">
            <label className="i-label" htmlFor="pos-azm-amount">AZM amount</label>
            <input id="pos-azm-amount" className="i-input i-num" type="number" value={azmInput} onChange={e => setAzmInput(e.target.value)}
              placeholder="0.00" style={amountField} />
          </div>
        )}
        <div style={{ display: 'flex', gap: 8 }}>
          <Button variant="ghost" size="lg" onClick={onClose}>Cancel</Button>
          <Button variant="primary" size="lg" icon={CheckCircle2} busy={isLoading} disabled={!canConfirm}
            onClick={() => onConfirm({ method, cashGiven: cashAmt, azmAmount: azmAmt })} style={{ flex: 1 }}>
            Confirm payment
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

export default function POS() {
  const { bizProfile, user } = useAuth();
  const { hasPermission } = usePermission();
  const qc = useQueryClient();
  const online = useOnlineStatus();
  // The offline queue of this business and this person only.
  const outbox = useMemo(() => posOutbox(bizProfile?.id, user?.id), [bizProfile?.id, user?.id]);
  const [cart, setCart] = useState([]);
  const [activeCategory, setActiveCategory] = useState('all');
  const [searchQ, setSearchQ] = useState('');
  const [showPayment, setShowPayment] = useState(false);
  const [completedOrder, setCompletedOrder] = useState(null);
  const [outboxCount, setOutboxCount] = useState(() => outbox.queued().length);
  // Queued sales the server refused for good: shown until the cashier has seen them.
  const [notRecorded, setNotRecorded] = useState(() => outbox.notRecorded());
  // Sales queued on this device before each queue had a business and a person.
  // They are never sent (whose they were cannot be proven): shown until dismissed.
  const [oldSales, setOldSales] = useState(() => legacySales());
  const [syncing, setSyncing] = useState(false);
  // Backend POS charge routes (pos/order, pos/cash-sale, pos/cash-close-tab)
  // all require orders.manage — the canonical key the server enforces.
  const canRing = hasPermission('orders.manage');
  const { isAdminView } = useAuth();

  const refreshOutbox = useCallback(() => {
    setOutboxCount(outbox.queued().length);
    setNotRecorded(outbox.notRecorded());
    setOldSales(legacySales());
  }, [outbox]);
  useEffect(() => { refreshOutbox(); }, [refreshOutbox]);

  const { data: productsData = [], isLoading: loadingProducts, error: productsError } = useQuery({
    queryKey: ['pos-products'],
    queryFn: () => productsApi.list({ limit: 200 }),
    enabled: !isAdminView, // product catalog is owner-only — refused in admin view
    select: d => Array.isArray(d) ? d : (d?.products || d?.data || []),
    staleTime: 5 * 60_000,
  });

  const categories = ['all', ...Array.from(new Set(productsData.map(p => (p.category || 'Other').toLowerCase())))];

  const visibleProducts = productsData.filter(p => {
    const inCat = activeCategory === 'all' || (p.category || 'Other').toLowerCase() === activeCategory;
    const inSearch = !searchQ || p.name?.toLowerCase().includes(searchQ.toLowerCase());
    return inCat && inSearch && p.isAvailable !== false;
  });

  const addToCart = (product) => {
    const price = cediPrice(product);
    if (price === null) return; // no cedi price: not sold at the till
    setCart(prev => {
      const existing = prev.find(i => i.id === product.id);
      if (existing) return prev.map(i => i.id === product.id ? { ...i, qty: i.qty + 1 } : i);
      return [...prev, { id: product.id, name: product.name, price, qty: 1, imageUrl: product.imageUrl || product.imageUrls?.[0] }];
    });
  };

  const updateQty = (id, delta) => setCart(prev => prev.map(i => i.id === id ? { ...i, qty: Math.max(0, i.qty + delta) } : i).filter(i => i.qty > 0));
  const clearCart = () => setCart([]);

  // Tax is SERVER authority: the backend computes it from the business's
  // DEFAULT tax preset at order time. The old hardcoded 2.5% lied whenever
  // the business's preset differed (including 0%). The pre-charge figure is
  // an ESTIMATE from the same configured preset; the receipt shows the
  // server-computed truth from the order response.
  // Only people the server answers the presets for ask; for the rest the
  // tax is "at checkout", worked out by the server.
  const canSeeTax = isAdminView || hasPermission(TAX_READ);
  const { data: taxPresets } = useQuery({
    queryKey: ['tax-presets'],
    queryFn: () => bookingOpsApi.taxPresets(),
    enabled: canSeeTax,
    staleTime: 5 * 60 * 1000,
    retry: 1,
    throwOnError: false,
  });
  const defaultTaxPreset = taxPresets?.presets?.find(p => p.isDefault) || null;
  const subtotal = cart.reduce((s, i) => s + i.price * i.qty, 0);
  const taxEstimate = estimateTax(subtotal, defaultTaxPreset);
  const taxRow = taxRowLabel(defaultTaxPreset);
  const total = subtotal + (taxEstimate ?? 0);

  // One durable idempotency identity per checkout INTENT (backend contract:
  // POST /pos/order dedupes on key + payload fingerprint and replays the
  // original order). MINTING a new key per attempt made a retry after a lost
  // response create a SECOND order and a second charge. The key is bound to
  // the cart fingerprint: it survives retries, changes only when the cart
  // changes, and is cleared on definitive success.
  const checkoutIntentRef = useRef(null);

  const placeOrderMutation = useMutation({
    mutationFn: async ({ method, cashGiven, azmAmount }) => {
      // The intent fingerprint covers EVERY client-controlled economic input
      // the backend folds into its POS idempotency fingerprint (business,
      // items, payment method, money fields, source). Same cart + changed
      // payment method or amount = NEW intent = NEW key — the backend would
      // refuse the old key as a fingerprint conflict, so it must never be
      // reused for changed economics. The exact same intent retries with the
      // SAME key, replaying the original order safely.
      const checkout = {
        cart,
        paymentMethod: method,
        cashGiven: method !== 'AZM' ? cashGiven : undefined,
        azmAmount: method !== 'CASH' ? azmAmount : undefined,
        source: 'POS',
        businessProfileId: bizProfile?.id,
      };
      const reusableKey = resolveIntentKey(checkoutIntentRef.current, checkout);
      if (!reusableKey) {
        checkoutIntentRef.current = { key: crypto.randomUUID(), fingerprint: checkoutIntentFingerprint(checkout) };
      }
      const payload = {
        // services/businessOS/posOrderService.js reads `quantity` (an integer, 1 to 50).
        items: cart.map(i => ({ productId: i.id, quantity: i.qty })),
        paymentMethod: method,
        cashGiven: method !== 'AZM' ? cashGiven : undefined,
        azmAmount: method !== 'CASH' ? azmAmount : undefined,
        idempotencyKey: checkoutIntentRef.current.key, source: 'POS',
      };
      if (!online) {
        outbox.enqueue({ type: 'CREATE_ORDER', payload }, {
          items: cart.map((i) => ({ name: i.name, qty: i.qty, price: i.price })), total, currency: 'GHS',
        });
        refreshOutbox();
        return { offline: true };
      }
      return request('/api/business-os/pos/order', { method: 'POST', body: JSON.stringify(payload) });
    },
    onSuccess: (data, vars) => {
      // The intent is settled (order created or safely enqueued offline with
      // its key). The next checkout mints a fresh identity.
      checkoutIntentRef.current = null;
      const amounts = receiptAmounts(data?.offline ? null : data, {
        subtotal, tax: taxEstimate ?? 0, total, cashGiven: vars.cashGiven,
      });
      setCompletedOrder({ items: cart, amounts, paymentMethod: vars.method, cashGiven: vars.cashGiven, offline: data?.offline || false });
      clearCart(); setShowPayment(false);
      qc.invalidateQueries({ queryKey: ['orders'] });
      if (!data?.offline) toast.go('Order placed!');
    },
    onError: (err) => {
      // A definitive server answer means the order did NOT go through. No
      // HTTP answer (network drop, timeout) means the outcome is UNKNOWN —
      // the order may exist. Telling the operator it "failed" invites a
      // double charge; the intent key is kept so a re-charge of the same
      // cart replays the original order instead of duplicating it.
      if (isUnknownOutcome(err)) {
        toast.stop('Connection lost — this order may have gone through', {
          description: 'Check Orders before charging the customer again. Retrying the same cart reuses the same checkout ID, so the backend blocks a duplicate charge.',
        });
      } else {
        toast.stop('Order failed: ' + err.message);
      }
    },
  });

  useEffect(() => {
    if (!online || outboxCount === 0) return;
    const syncOutbox = async () => {
      setSyncing(true);
      const { synced, kept, voided } = await outbox.sync(
        (payload) => request('/api/business-os/pos/order', { method: 'POST', body: JSON.stringify(payload) }),
      );
      refreshOutbox(); setSyncing(false);
      if (synced > 0) { toast.go(`${synced} offline order(s) synced!`); qc.invalidateQueries({ queryKey: ['orders'] }); }
      if (voided.length > 0) {
        toast.stop(`${voided.length} queued sale${voided.length === 1 ? ' was' : 's were'} not recorded`, {
          description: 'The server refused it three times. Its receipt is void: take the money back or ring it up again.',
        });
      }
      if (kept > 0) toast.stop(`${kept} order(s) are not sent yet — will retry.`);
    };
    syncOutbox();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online, outboxCount, outbox]);

  const tileGrid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 12 };
  const itemCount = cart.reduce((s, i) => s + i.qty, 0);

  return (
    // From a tablet up the till fills its sheet and the items scroll beside
    // the cart. On a phone the page scrolls and the cart stays at the bottom.
    <div className="flex flex-col md:flex-row gap-4 md:h-full md:min-h-[480px]">
      {/* The items */}
      <section aria-label="Items" className="flex-1 min-w-0 md:min-h-0 flex flex-col gap-3">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ position: 'relative', flex: '1 1 220px', maxWidth: 380, minWidth: 0 }}>
            <Input icon={Search} value={searchQ} onChange={e => setSearchQ(e.target.value)} placeholder="Search items…" aria-label="Search items"
              style={{ height: 'var(--h-lg)', paddingRight: searchQ ? 44 : undefined }} />
            {searchQ && (
              <Button variant="ghost" size="sm" iconOnly icon={X} aria-label="Clear the search" onClick={() => setSearchQ('')}
                style={{ position: 'absolute', right: 6, top: '50%', translate: '0 -50%' }} />
            )}
          </div>
          <Tag tone={online ? 'go' : 'hold'}>{online ? (syncing ? 'Syncing…' : 'Online') : 'Offline'}</Tag>
          {outboxCount > 0 && <Tag tone="hold">{outboxCount} queued</Tag>}
        </div>

        {/* Categories */}
        <div style={{ display: 'flex', gap: 8, overflowX: 'auto', flex: 'none', paddingBottom: 2 }}>
          {categories.map(cat => {
            const Icon = CAT_ICONS[cat] || TagIcon;
            const isActive = activeCategory === cat;
            return (
              <button key={cat} type="button" onClick={() => setActiveCategory(cat)} style={chip(isActive)}>
                <Icon size={16} strokeWidth={1.75} />
                {asWords(cat)}
              </button>
            );
          })}
        </div>

        {/* Queued sales the server refused for good, and sales queued before
            the update: never dropped or sent in silence. */}
        {(notRecorded.length > 0 || oldSales.length > 0) && (
          <div data-testid="pos-not-recorded" role="alert" className="i-banner i-banner--stop" style={{ flex: 'none', maxHeight: '40%', overflowY: 'auto' }}>
            <AlertTriangle size={18} strokeWidth={1.75} />
            <div className="i-banner__body" style={{ display: 'grid', gap: 10 }}>
              {notRecorded.length > 0 && (
                <div className="i-banner__title">
                  {notRecorded.length === 1 ? 'A sale rung up offline was not recorded.' : `${notRecorded.length} sales rung up offline were not recorded.`}
                  {' '}Their receipts are void: take the money back or ring the sale up again.
                </div>
              )}
              {notRecorded.map((sale) => (
                <div key={sale.id} data-testid="pos-not-recorded-sale" style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, paddingTop: 10, borderTop: '1px solid var(--stop-edge)' }}>
                  <div style={{ minWidth: 0 }}>
                    <span className="i-strong">Receipt void</span>
                    {' · '}{when(sale.ts)}
                    {sale.receipt?.items?.length ? ` · ${sale.receipt.items.map((i) => `${i.qty}× ${i.name}`).join(', ')}` : ''}
                    {sale.receipt?.total != null ? ` · ${moneyText(sale.receipt.total, sale.receipt.currency || 'GHS')} (the till's estimate)` : ''}
                    {sale.lastReason && <div className="i-small">The server said: {sale.lastReason}</div>}
                  </div>
                  <Button size="sm" style={{ flex: 'none' }} onClick={() => { outbox.acknowledge(sale.id); refreshOutbox(); }}>Seen</Button>
                </div>
              ))}
              {oldSales.length > 0 && (
                <div data-testid="pos-not-recorded-legacy" style={{ display: 'grid', gap: 10 }}>
                  <div className="i-banner__title">
                    {oldSales.length === 1 ? 'A sale rung up offline before the last update was not recorded.' : `${oldSales.length} sales rung up offline before the last update were not recorded.`}
                    {' '}They will not be sent: this device cannot tell which business or cashier they were for. Check whether the customer paid, and ring the sale up again if needed.
                  </div>
                  {oldSales.map((sale) => (
                    <div key={sale.id} data-testid="pos-not-recorded-legacy-sale" style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, paddingTop: 10, borderTop: '1px solid var(--stop-edge)' }}>
                      <div style={{ minWidth: 0 }}>
                        <span className="i-strong">From before the update</span>
                        {' · '}{sale.ts != null ? when(sale.ts) : 'time not recorded'}
                        {sale.items.length > 0 && ` · ${sale.items.map((line) => `${line.qty ?? '?'}× ${productsData.find((p) => p.id === line.productId)?.name || 'an item this till does not list'}`).join(', ')}`}
                        {/* The old till kept no total and no currency: what was handed over is shown as it was typed, and cash and AZM are never added. */}
                        {sale.cashGiven != null && ` · cash handed over ${moneyText(sale.cashGiven, null)}`}
                        {sale.azmAmount != null && ` · AZM ${sale.azmAmount.toFixed(2)}`}
                      </div>
                      <Button size="sm" style={{ flex: 'none' }} onClick={() => { dismissLegacySale(sale.id); refreshOutbox(); }}>Dismiss</Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Grid */}
        <div className="md:flex-1 md:min-h-0 md:overflow-y-auto" style={{ margin: '0 -4px', padding: '2px 4px 4px' }}>
          {loadingProducts ? (
            <div style={tileGrid}>
              {Array.from({ length: 12 }).map((_, i) => <Skel key={i} h={188} style={{ borderRadius: 'var(--r4)' }} />)}
            </div>
          ) : isAdminView ? (
            <OwnerOnlyRefusal label="The product catalog (POS can only run for the business owner)" testId="pos-owner-only-products" />
          ) : productsError ? (
            <div data-testid="pos-products-failed" role="status" className="i-failed" style={{ height: '100%' }}>
              <span className="i-failed__icon">
                {productsError.statusCode === 403 ? <Ban size={22} strokeWidth={1.75} /> : <CloudOff size={22} strokeWidth={1.75} />}
              </span>
              <div className="i-failed__title">
                {productsError.statusCode === 403 ? 'The menu is not open to you' : 'The menu could not be loaded just now'}
              </div>
              <div className="i-failed__body">
                {productsError.statusCode === 403
                  ? 'Ringing up items needs the right to see the menu or the products. Ask the owner to add it in Settings, under Team Access.'
                  : 'Nothing can be rung up until it loads. Refresh to try again.'}
              </div>
            </div>
          ) : visibleProducts.length === 0 ? (
            <Empty icon={Package} title="No items found" />
          ) : (
            <div style={tileGrid}>
              {visibleProducts.map(product => {
                const cartItem = cart.find(i => i.id === product.id);
                const price = cediPrice(product);
                const photo = safeImageUrl(product.imageUrl);
                return (
                  <button key={product.id} type="button"
                    onClick={() => addToCart(product)}
                    disabled={price === null}
                    data-testid="pos-item"
                    className="i-card"
                    style={{
                      display: 'flex', flexDirection: 'column', minWidth: 0, padding: 0, overflow: 'hidden', textAlign: 'left',
                      borderRadius: 'var(--r4)', font: 'inherit', color: 'var(--text)', opacity: price === null ? 0.62 : 1,
                      cursor: price === null ? 'not-allowed' : 'pointer',
                      ...(cartItem ? { borderColor: 'var(--accent-ink)', outline: '1px solid var(--accent-ink)', outlineOffset: -2 } : null),
                    }}>
                    <div className="aspect-[16/10] md:aspect-[4/3]" style={{ position: 'relative', display: 'grid', placeItems: 'center', background: 'var(--surface-sunk)' }}>
                      {photo
                        ? <img src={photo} alt={product.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                        : <Package size={20} strokeWidth={1.75} style={{ color: 'var(--text-3)' }} />}
                      {cartItem && (
                        <span className="i-num"
                          style={{ position: 'absolute', top: 8, right: 8, minWidth: 28, height: 28, padding: '0 8px', display: 'grid', placeItems: 'center', borderRadius: 'var(--rp)', background: 'var(--text)', color: 'var(--surface)', fontSize: 14, fontWeight: 600 }}>
                          {cartItem.qty}
                        </span>
                      )}
                    </div>
                    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8, padding: '10px 12px 12px' }}>
                      <span style={{ font: '500 14px/1.35 var(--font)', color: 'var(--text)', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{product.name}</span>
                      <div style={{ ...row, marginTop: 'auto', gap: 8 }}>
                        {price === null
                          ? <span className="i-small" title="Set a cedi price for it in Products to sell it at the till">No cedi price</span>
                          : <span className="i-num" style={{ fontSize: 15, fontWeight: 600, color: 'var(--text)' }}>{fmt(price)}</span>}
                        {product.stockQuantity != null && product.stockQuantity < 5 && (
                          <span className="i-num" style={{ fontSize: 13, fontWeight: 500, color: 'var(--stop)', flex: 'none' }}>{product.stockQuantity} left</span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* The cart */}
      {/* Sticky: on a phone it rides at the bottom of the sheet over the
          items; beside them it already fills the height and never moves. */}
      <aside aria-label="Cart" className="i-card w-full md:w-80 xl:w-96 max-h-[45vh] md:max-h-none"
        style={{ position: 'sticky', bottom: -16, zIndex: 3, flex: 'none', display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'hidden' }}>
        <div className="i-card__head" style={{ flex: 'none' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <ShoppingCart size={18} strokeWidth={1.75} style={{ color: 'var(--text-2)' }} />
            <h2 className="i-h3">Cart</h2>
            {cart.length > 0 && <span className="i-count">{itemCount}</span>}
          </div>
          {cart.length > 0 && (
            <Button variant="ghost" size="sm" icon={Trash2} onClick={clearCart}>Clear the cart</Button>
          )}
        </div>

        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '0 16px', display: 'flex', flexDirection: 'column' }}>
          {cart.length === 0 ? (
            <>
              <div className="hidden md:block" style={{ margin: 'auto 0' }}>
                <Empty icon={ShoppingCart} title="Nothing in the cart yet" body="Tap an item to add it here." />
              </div>
              <p className="i-small md:hidden" style={{ margin: 0, padding: '12px 0 14px' }}>Nothing in the cart yet. Tap an item to add it here.</p>
            </>
          ) : (
            <div className="i-rows">
              {cart.map(item => (
                <div key={item.id} className="i-row" style={{ alignItems: 'flex-start' }}>
                  <div style={{ width: 44, height: 44, flex: 'none', borderRadius: 'var(--r2)', overflow: 'hidden', display: 'grid', placeItems: 'center', background: 'var(--surface-sunk)' }}>
                    {safeImageUrl(item.imageUrl)
                      ? <img src={safeImageUrl(item.imageUrl)} alt={item.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                      : <Package size={18} strokeWidth={1.75} style={{ color: 'var(--text-3)' }} />}
                  </div>
                  <div style={{ flex: 1, minWidth: 0, display: 'grid', gap: 6 }}>
                    <div style={row}>
                      <span style={{ font: '500 14px/1.35 var(--font)', color: 'var(--text)', minWidth: 0, overflowWrap: 'anywhere' }}>{item.name}</span>
                      <span className="i-num" style={{ ...figure, fontWeight: 600, flex: 'none' }}>{fmt(item.price * item.qty)}</span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <span className="i-small i-num">{fmt(item.price)} each</span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 4, flex: 'none' }}>
                        <Button iconOnly icon={Minus} aria-label={`One fewer ${item.name}`} onClick={() => updateQty(item.id, -1)} style={stepper} />
                        <span className="i-num" style={{ minWidth: 28, textAlign: 'center', fontSize: 15, fontWeight: 600, color: 'var(--text)' }}>{item.qty}</span>
                        <Button iconOnly icon={Plus} aria-label={`One more ${item.name}`} onClick={() => updateQty(item.id, 1)} style={stepper} />
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {cart.length > 0 && (
          <div style={{ flex: 'none', display: 'grid', gap: 12, padding: 16, borderTop: '1px solid var(--line)' }}>
            <div style={{ display: 'grid', gap: 6 }}>
              <div style={row}><span className="i-text">Subtotal</span><span className="i-num" style={figure}>{fmt(subtotal)}</span></div>
              <div style={row}><span className="i-text">{taxRow}</span><span className="i-num" style={figure}>{taxEstimate == null ? 'at checkout' : fmt(taxEstimate)}</span></div>
              <div style={{ ...row, alignItems: 'center', marginTop: 4, paddingTop: 10, borderTop: '1px solid var(--line)' }}>
                <span className="i-h3">Total</span>
                <span className="i-num text-[24px] md:text-[30px]" style={{ fontWeight: 600, lineHeight: 1.15, letterSpacing: '-0.02em', color: 'var(--text)', whiteSpace: 'nowrap' }}>{fmt(total)}</span>
              </div>
            </div>
            <Button variant="primary" size="lg" icon={Banknote} onClick={() => setShowPayment(true)} disabled={!canRing} style={{ width: '100%' }}>
              Charge {fmt(total)}
            </Button>
            {!online && (
              <p className="i-small" style={{ margin: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, color: 'var(--hold)' }}>
                <WifiOff size={14} strokeWidth={1.75} /> Order will be queued offline
              </p>
            )}
          </div>
        )}
      </aside>

      {showPayment && (
        <PaymentModal total={total} onClose={() => setShowPayment(false)}
          onConfirm={(payData) => placeOrderMutation.mutate(payData)} isLoading={placeOrderMutation.isPending} />
      )}
      {completedOrder && (
        <ReceiptModal order={completedOrder} bizName={bizProfile?.businessName} onClose={() => setCompletedOrder(null)} />
      )}
    </div>
  );
}

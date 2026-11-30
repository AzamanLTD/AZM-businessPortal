/**
 * POS — Point of Sale (Section 2, Phase 2)
 * Touch-optimized, offline-aware, cash + AZM balance + split payments.
 */
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { m, AnimatePresence } from 'motion/react';
import { products as productsApi } from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';
import { usePermission } from '@/hooks/usePermission';
import { request } from '@/lib/apiCore';
import { bookingOpsApi } from '@/lib/marketplaceApi';
import {
  checkoutIntentFingerprint, resolveIntentKey, estimateTax, taxRowLabel, receiptAmounts, isUnknownOutcome,
} from '@/lib/posCheckout';
import { cn } from '@/lib/utils';
import { fmtCedi, fmtDollar, toNumber } from '@/lib/commerceMoney';
import { dismissLegacySale, legacySales, posOutbox } from '@/lib/posOutbox';
import { toast } from '@/lib/toast';
import { safeImageUrl } from '@/lib/safeUrl';
import { Card, Button, Tag, Dialog, Empty, Skel, Input } from '@/components/instrument';
import OwnerOnlyRefusal from '@/components/OwnerOnlyRefusal';
import {
  ShoppingCart, Plus, Minus, X, Trash2, Banknote,
  CheckCircle2, Printer, Search,
  Wifi, WifiOff, Clock, Package, Utensils, Coffee,
  ShoppingBag, Zap, RefreshCw, TagIcon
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
      <m.div initial={{ scale: 0.92, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.92, opacity: 0 }}
        className="bg-[var(--f-surface)] rounded-2xl shadow-2xl max-w-sm w-full overflow-hidden">
        <div style={{ background: 'var(--f-tint-color)' }} className="p-6 text-center text-[var(--f-text)]">
          <div className="text-2xl font-bold">{bizName || 'AZM POS'}</div>
          <div className="text-[var(--f-text)]/80 text-sm mt-1">{now}</div>
        </div>
        <div className="p-5 space-y-2">
          {order.items.map((item, i) => (
            <div key={i} className="flex justify-between text-sm">
              <span className="text-[var(--text-2)]">{item.qty}× {item.name}</span>
              <span className="font-semibold tabular-nums">{fmt(item.price * item.qty)}</span>
            </div>
          ))}
          <div className="border-t border-gray-200 my-2 pt-2 space-y-2">
            {order.amounts?.subtotal != null && (
              <div className="flex justify-between text-sm text-[var(--text-3)]">
                <span>Subtotal</span><span className="tabular-nums">{total(order.amounts.subtotal)}</span>
              </div>
            )}
            {order.amounts?.tax != null && (
              <div className="flex justify-between text-sm text-[var(--text-3)]">
                <span>Tax</span><span className="tabular-nums">{total(order.amounts.tax)}</span>
              </div>
            )}
            <div className="flex justify-between font-bold text-base">
              <span>Total</span><span className="tabular-nums" data-testid="receipt-total" style={{ color: 'var(--f-tint-color)' }}>{total(order.amounts?.total)}</span>
            </div>
            {currency !== 'GHS' && order.amounts?.authoritative && (
              <div data-testid="receipt-currency-note" className="text-xs text-[var(--text-3)]">
                {currency === 'USDC'
                  ? 'The server recorded this sale in USDC. The lines above are the till\u2019s cedi prices.'
                  : 'The server did not say which currency it recorded this sale in.'}
              </div>
            )}
          </div>
          <div className="flex justify-between text-sm text-[var(--text-3)]">
            <span>Payment</span><span className="font-medium capitalize">{order.paymentMethod || 'cash'}</span>
          </div>
          {!order.amounts?.authoritative && (
            <div className="flex justify-between text-xs text-[var(--text-3)] pt-1">
              <span>Offline sale</span><span>Totals are a local estimate, confirmed when the order syncs</span>
            </div>
          )}
          {order.cashGiven > 0 && order.amounts?.change != null && (
            <div className="flex justify-between text-sm font-semibold text-green-600">
              <span>Change</span><span className="tabular-nums">{total(order.amounts.change)}</span>
            </div>
          )}
          {order.offline && (
            <div className="mt-3 bg-warn-bg border border-warn rounded-lg p-2 text-xs text-warn text-center">
              ⚠️ Offline sale — will sync when connection restores
            </div>
          )}
        </div>
        <div className="px-5 pb-5 flex gap-2">
          <button onClick={() => window.print()} className="flex-1 flex items-center justify-center gap-2 bg-[var(--surface-sunk)] text-[var(--text-2)] rounded-xl py-3 text-sm font-semibold transition-colors">
            <Printer className="w-4 h-4" /> Print
          </button>
          <button onClick={onClose} className="flex-1 flex items-center justify-center gap-2 text-[var(--f-text)] rounded-xl py-3 text-sm font-semibold transition-colors" style={{ background: 'var(--f-tint-color)' }}>
            <CheckCircle2 className="w-4 h-4" /> Done
          </button>
        </div>
      </m.div>
    </div>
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
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 backdrop-blur-sm p-4">
      <m.div initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 40, opacity: 0 }}
        style={{ background: 'var(--f-surface-sunken)', borderColor: 'var(--f-line)' }}
        className="border rounded-2xl shadow-2xl w-full max-w-md">
        <div className="flex items-center justify-between px-6 pt-5 pb-4 border-b" style={{ borderColor: 'var(--f-line)' }}>
          <h3 className="font-bold text-lg" style={{ color: 'var(--f-text)' }}>Payment</h3>
          <button onClick={onClose} className="p-1.5 rounded-lg transition-colors" style={{ color: 'var(--f-text-3)' }}><X className="w-5 h-5" /></button>
        </div>
        <div className="p-6 space-y-5">
          <div className="text-center">
            <div className="text-sm mb-1" style={{ color: 'var(--f-text-3)' }}>Amount Due</div>
            <div className="text-4xl font-bold tabular-nums" style={{ color: 'var(--f-text)' }}>{fmt(total)}</div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {METHODS.map(m => (
              <button key={m.id} onClick={() => setMethod(m.id)}
                className={cn('flex flex-col items-center gap-1.5 p-3 rounded-xl border-2 text-xs font-semibold transition-all', method === m.id ? 'border-current' : 'border-gray-200 text-[var(--text-3)] hover:border-gray-300')}
                style={method === m.id ? { borderColor: 'var(--f-tint-color)', color: 'var(--f-tint-color)', background: 'var(--f-surface-sunken)' } : {}}>
                <m.icon className="w-5 h-5" />{m.label}
              </button>
            ))}
          </div>
          {(method === 'CASH' || method === 'SPLIT') && (
            <div className="space-y-2">
              <label className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--f-text-3)' }}>{method === 'SPLIT' ? 'Cash Amount' : 'Cash Given'}</label>
              <input type="number" value={cashInput} onChange={e => setCashInput(e.target.value)} placeholder={cashRequired.toFixed(2)}
                className="w-full bg-[var(--f-surface)] border rounded-xl px-4 py-3 text-lg font-bold tabular-nums focus:outline-none" style={{ borderColor: 'var(--f-line)', color: 'var(--f-text)' }} />
              {change > 0 && (
                <div className="bg-ok-bg border border-ok rounded-lg px-3 py-2 text-sm flex justify-between">
                  <span className="text-ok">Change</span><span className="font-bold text-ok tabular-nums">{fmt(change)}</span>
                </div>
              )}
            </div>
          )}
          {method === 'SPLIT' && (
            <div className="space-y-2">
              <label className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--f-text-3)' }}>AZM Amount</label>
              <input type="number" value={azmInput} onChange={e => setAzmInput(e.target.value)} placeholder="0.00"
                className="w-full bg-[var(--f-surface)] border rounded-xl px-4 py-3 text-lg font-bold tabular-nums focus:outline-none" style={{ borderColor: 'var(--f-line)', color: 'var(--f-text)' }} />
            </div>
          )}
          <button onClick={() => onConfirm({ method, cashGiven: cashAmt, azmAmount: azmAmt })} disabled={!canConfirm || isLoading}
            className="w-full py-4 text-[var(--f-text)] font-bold rounded-xl text-base transition-all active:scale-[0.98] flex items-center justify-center gap-2 shadow-sm disabled:opacity-40"
            style={{ background: 'var(--f-tint-color)' }}>
            {isLoading ? <RefreshCw className="w-5 h-5 animate-spin" /> : <CheckCircle2 className="w-5 h-5" />}
            Confirm Payment
          </button>
        </div>
      </m.div>
    </div>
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

  return (
    <div className="flex overflow-hidden" style={{ height: 'calc(100vh - 4rem)', background: 'var(--f-bg)' }}>
      {/* Product Grid */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {/* Toolbar */}
        <div className="flex items-center gap-3 px-5 py-3 border-b" style={{ borderColor: 'var(--f-line)', background: 'var(--f-surface-sunken)' }}>
          <div className="relative flex-1 max-w-xs">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4" style={{ color: 'var(--f-text-3)' }} />
            <input value={searchQ} onChange={e => setSearchQ(e.target.value)} placeholder="Search items…"
              className="w-full pl-9 pr-4 py-2.5 bg-[var(--f-surface)] border rounded-xl text-sm focus:outline-none"
              style={{ borderColor: 'var(--f-line)', color: 'var(--f-text)' }} />
            {searchQ && <button onClick={() => setSearchQ('')} className="absolute right-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--f-text-3)' }}><X className="w-3.5 h-3.5" /></button>}
          </div>
          <div className={cn('flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border', online ? 'bg-ok-bg text-ok border-ok' : 'bg-warn-bg text-warn border-warn')}>
            {online ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            {online ? (syncing ? 'Syncing…' : 'Online') : 'Offline'}
          </div>
          {outboxCount > 0 && (
            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-warn-bg text-warn border border-warn">
              <Clock className="w-3.5 h-3.5" />{outboxCount} queued
            </div>
          )}
        </div>

        {/* Categories */}
        <div className="flex items-center gap-1.5 px-5 py-3 overflow-x-auto no-scrollbar border-b" style={{ borderColor: 'var(--f-line)', background: 'var(--f-surface-sunken)' }}>
          {categories.map(cat => {
            const Icon = CAT_ICONS[cat] || TagIcon;
            const isActive = activeCategory === cat;
            return (
              <button key={cat} onClick={() => setActiveCategory(cat)}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-semibold whitespace-nowrap transition-all border"
                style={isActive ? { background: 'var(--f-tint-color)', color: '#fff', borderColor: 'var(--f-tint-color)' } : { background: 'white', color: 'var(--f-text-3)', borderColor: 'var(--f-line)' }}>
                <Icon className="w-3.5 h-3.5" />
                {cat.charAt(0).toUpperCase() + cat.slice(1)}
              </button>
            );
          })}
        </div>

        {/* Queued sales the server refused for good, and sales queued before
            the update: never dropped or sent in silence. */}
        {(notRecorded.length > 0 || oldSales.length > 0) && (
          <div data-testid="pos-not-recorded" role="alert" className="px-5 py-3 border-b space-y-2" style={{ borderColor: 'var(--f-line)', background: 'var(--stop-bg, #fdecec)' }}>
            {notRecorded.length > 0 && (
              <div className="text-sm font-semibold" style={{ color: 'var(--stop, #b42318)' }}>
                {notRecorded.length === 1 ? 'A sale rung up offline was not recorded.' : `${notRecorded.length} sales rung up offline were not recorded.`}
                {' '}Their receipts are void: take the money back or ring the sale up again.
              </div>
            )}
            {notRecorded.map((sale) => (
              <div key={sale.id} data-testid="pos-not-recorded-sale" className="flex items-start justify-between gap-3 text-xs" style={{ color: 'var(--f-text)' }}>
                <div>
                  <span className="font-semibold">Receipt void</span>
                  {' · '}{when(sale.ts)}
                  {sale.receipt?.items?.length ? ` · ${sale.receipt.items.map((i) => `${i.qty}× ${i.name}`).join(', ')}` : ''}
                  {sale.receipt?.total != null ? ` · ${moneyText(sale.receipt.total, sale.receipt.currency || 'GHS')} (the till's estimate)` : ''}
                  {sale.lastReason && <div style={{ color: 'var(--f-text-3)' }}>The server said: {sale.lastReason}</div>}
                </div>
                <button type="button" className="shrink-0 underline" onClick={() => { outbox.acknowledge(sale.id); refreshOutbox(); }}>Seen</button>
              </div>
            ))}
            {oldSales.length > 0 && (
              <div data-testid="pos-not-recorded-legacy" className="space-y-2">
                <div className="text-sm font-semibold" style={{ color: 'var(--stop, #b42318)' }}>
                  {oldSales.length === 1 ? 'A sale rung up offline before the last update was not recorded.' : `${oldSales.length} sales rung up offline before the last update were not recorded.`}
                  {' '}They will not be sent: this device cannot tell which business or cashier they were for. Check whether the customer paid, and ring the sale up again if needed.
                </div>
                {oldSales.map((sale) => (
                  <div key={sale.id} data-testid="pos-not-recorded-legacy-sale" className="flex items-start justify-between gap-3 text-xs" style={{ color: 'var(--f-text)' }}>
                    <div>
                      <span className="font-semibold">From before the update</span>
                      {' · '}{sale.ts != null ? when(sale.ts) : 'time not recorded'}
                      {sale.items.length > 0 && ` · ${sale.items.map((line) => `${line.qty ?? '?'}× ${productsData.find((p) => p.id === line.productId)?.name || 'an item this till does not list'}`).join(', ')}`}
                      {/* The old till kept no total and no currency: what was handed over is shown as it was typed, and cash and AZM are never added. */}
                      {sale.cashGiven != null && ` · cash handed over ${moneyText(sale.cashGiven, null)}`}
                      {sale.azmAmount != null && ` · AZM ${sale.azmAmount.toFixed(2)}`}
                    </div>
                    <button type="button" className="shrink-0 underline" onClick={() => { dismissLegacySale(sale.id); refreshOutbox(); }}>Dismiss</button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Grid */}
        <div className="flex-1 overflow-y-auto p-5">
          {loadingProducts ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
              {Array.from({ length: 12 }).map((_, i) => (
                <div key={i} className="aspect-[3/4] rounded-2xl animate-pulse" style={{ background: 'var(--f-line)' }} />
              ))}
            </div>
          ) : isAdminView ? (
            <OwnerOnlyRefusal label="The product catalog (POS can only run for the business owner)" testId="pos-owner-only-products" />
          ) : productsError ? (
            <div data-testid="pos-products-failed" role="status" className="flex flex-col items-center justify-center h-full gap-2 text-center" style={{ color: 'var(--f-text-2)' }}>
              <Package className="w-10 h-10 opacity-30" />
              <p className="text-sm font-semibold" style={{ color: 'var(--f-text)' }}>
                {productsError.statusCode === 403 ? 'The menu is not open to you' : 'The menu could not be loaded just now'}
              </p>
              <p className="text-xs max-w-sm">
                {productsError.statusCode === 403
                  ? 'Ringing up items needs the right to see the menu or the products. Ask the owner to add it in Settings, under Team Access.'
                  : 'Nothing can be rung up until it loads. Refresh to try again.'}
              </p>
            </div>
          ) : visibleProducts.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full gap-3" style={{ color: 'var(--f-text-3)' }}>
              <Package className="w-12 h-12 opacity-30" /><p className="text-sm">No items found</p>
            </div>
          ) : (
            <m.div variants={{ show: { transition: { staggerChildren: 0.03 } } }} initial="hidden" animate="show"
              className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
              {visibleProducts.map(product => {
                const cartItem = cart.find(i => i.id === product.id);
                const price = cediPrice(product);
                return (
                  <m.button key={product.id}
                    variants={{ hidden: { opacity: 0, y: 12 }, show: { opacity: 1, y: 0 } }}
                    onClick={() => addToCart(product)}
                    disabled={price === null}
                    data-testid="pos-item"
                    className="group relative flex flex-col bg-[var(--f-surface)] border rounded-2xl overflow-hidden shadow-sm hover:shadow-md transition-all active:scale-[0.97] text-left disabled:opacity-60"
                    style={{ borderColor: 'var(--f-line)' }}>
                    <div className="aspect-square relative overflow-hidden" style={{ background: 'var(--f-bg)' }}>
                      {safeImageUrl(product.imageUrl)
                        ? <img src={safeImageUrl(product.imageUrl)} alt={product.name} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" />
                        : <div className="w-full h-full flex items-center justify-center"><Package className="w-10 h-10 opacity-20" style={{ color: 'var(--f-text-3)' }} /></div>
                      }
                      {cartItem && (
                        <div className="absolute top-2 right-2 w-6 h-6 rounded-full text-[var(--f-text)] text-xs font-bold flex items-center justify-center shadow-md" style={{ background: 'var(--f-tint-color)' }}>
                          {cartItem.qty}
                        </div>
                      )}
                      <div className="absolute inset-0 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center" style={{ background: 'rgba(108,79,209,0.08)' }}>
                        <Plus className="w-7 h-7 drop-shadow" style={{ color: 'var(--f-tint-color)' }} />
                      </div>
                    </div>
                    <div className="p-3 flex-1 flex flex-col">
                      <span className="text-sm font-semibold line-clamp-2" style={{ color: 'var(--f-text)' }}>{product.name}</span>
                      <div className="mt-auto pt-2 flex items-center justify-between">
                        {price === null
                          ? <span className="text-xs font-medium" style={{ color: 'var(--f-text-3)' }} title="Set a cedi price for it in Products to sell it at the till">No cedi price</span>
                          : <span className="text-sm font-bold tabular-nums" style={{ color: 'var(--f-tint-color)' }}>{fmt(price)}</span>}
                        {product.stockQuantity != null && product.stockQuantity < 5 && (
                          <span className="text-xs font-medium" style={{ color: 'var(--f-bad)' }}>{product.stockQuantity} left</span>
                        )}
                      </div>
                    </div>
                  </m.button>
                );
              })}
            </m.div>
          )}
        </div>
      </div>

      {/* Cart Panel */}
      <div className="w-80 xl:w-96 flex flex-col border-l" style={{ borderColor: 'var(--f-line)', background: 'var(--f-surface-sunken)' }}>
        <div className="flex items-center justify-between px-5 py-4 border-b" style={{ borderColor: 'var(--f-line)' }}>
          <div className="flex items-center gap-2">
            <ShoppingCart className="w-5 h-5" style={{ color: 'var(--f-tint-color)' }} />
            <h2 className="font-bold" style={{ color: 'var(--f-text)' }}>Cart</h2>
            {cart.length > 0 && (
              <span className="text-xs font-bold text-[var(--f-text)] px-2 py-0.5 rounded-full" style={{ background: 'var(--f-tint-color)' }}>
                {cart.reduce((s, i) => s + i.qty, 0)}
              </span>
            )}
          </div>
          {cart.length > 0 && (
            <button onClick={clearCart} className="text-xs font-semibold flex items-center gap-1 px-2 py-1 rounded-lg transition-colors"
              style={{ color: 'var(--f-bad)' }}>
              <Trash2 className="w-3.5 h-3.5" /> Clear
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-2">
          <AnimatePresence>
            {cart.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-full gap-3" style={{ color: 'var(--f-text-3)' }}>
                <ShoppingCart className="w-12 h-12 opacity-20" />
                <p className="text-sm text-center">Tap items on the left<br/>to add them here</p>
              </div>
            ) : cart.map(item => (
              <m.div key={item.id} initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }}
                className="flex items-center gap-3 bg-[var(--f-surface)] border rounded-xl p-3" style={{ borderColor: 'var(--f-line)' }}>
                <div className="w-10 h-10 rounded-lg overflow-hidden flex-shrink-0" style={{ background: 'var(--f-bg)' }}>
                  {safeImageUrl(item.imageUrl)
                    ? <img src={safeImageUrl(item.imageUrl)} alt={item.name} className="w-full h-full object-cover" />
                    : <div className="w-full h-full flex items-center justify-center"><Package className="w-4 h-4 opacity-30" /></div>
                  }
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold truncate" style={{ color: 'var(--f-text)' }}>{item.name}</p>
                  <p className="text-xs tabular-nums" style={{ color: 'var(--f-text-3)' }}>{fmt(item.price)}</p>
                </div>
                <div className="flex items-center gap-1 flex-shrink-0">
                  <button onClick={() => updateQty(item.id, -1)} className="w-7 h-7 rounded-lg border flex items-center justify-center transition-colors hover:bg-bad-bg:border-bad"
                    style={{ background: 'var(--f-bg)', borderColor: 'var(--f-line)', color: 'var(--f-text-2)' }}>
                    <Minus className="w-3 h-3" />
                  </button>
                  <span className="w-7 text-center text-sm font-bold tabular-nums" style={{ color: 'var(--f-text)' }}>{item.qty}</span>
                  <button onClick={() => updateQty(item.id, 1)} className="w-7 h-7 rounded-lg border flex items-center justify-center transition-colors"
                    style={{ background: 'var(--f-bg)', borderColor: 'var(--f-line)', color: 'var(--f-text-2)' }}>
                    <Plus className="w-3 h-3" />
                  </button>
                </div>
                <span className="text-sm font-bold tabular-nums w-16 text-right" style={{ color: 'var(--f-text)' }}>{fmt(item.price * item.qty)}</span>
              </m.div>
            ))}
          </AnimatePresence>
        </div>

        {cart.length > 0 && (
          <div className="p-5 border-t bg-[var(--f-surface)] space-y-3" style={{ borderColor: 'var(--f-line)' }}>
            <div className="space-y-1.5 text-sm">
              <div className="flex justify-between" style={{ color: 'var(--f-text-2)' }}>
                <span>Subtotal</span><span className="tabular-nums">{fmt(subtotal)}</span>
              </div>
              <div className="flex justify-between" style={{ color: 'var(--f-text-2)' }}>
                <span>{taxRow}</span><span className="tabular-nums">{taxEstimate == null ? 'at checkout' : fmt(taxEstimate)}</span>
              </div>
              <div className="flex justify-between font-bold text-base pt-1 border-t mt-1" style={{ borderColor: 'var(--f-line)', color: 'var(--f-text)' }}>
                <span>Total</span><span className="tabular-nums" style={{ color: 'var(--f-tint-color)' }}>{fmt(total)}</span>
              </div>
            </div>
            <button onClick={() => setShowPayment(true)} disabled={!canRing}
              className="w-full py-4 text-[var(--f-text)] font-bold rounded-xl text-base transition-all active:scale-[0.98] flex items-center justify-center gap-2 shadow-sm disabled:opacity-40"
              style={{ background: 'var(--f-tint-color)' }}>
              <Zap className="w-5 h-5" /> Charge {fmt(total)}
            </button>
            {!online && (
              <p className="text-xs text-center flex items-center justify-center gap-1 text-warn">
                <WifiOff className="w-3 h-3" /> Order will be queued offline
              </p>
            )}
          </div>
        )}
      </div>

      <AnimatePresence>
        {showPayment && (
          <PaymentModal total={total} onClose={() => setShowPayment(false)}
            onConfirm={(payData) => placeOrderMutation.mutate(payData)} isLoading={placeOrderMutation.isPending} />
        )}
        {completedOrder && (
          <ReceiptModal order={completedOrder} bizName={bizProfile?.businessName} onClose={() => setCompletedOrder(null)} />
        )}
      </AnimatePresence>
    </div>
  );
}

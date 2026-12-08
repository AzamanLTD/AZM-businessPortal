/**
 * POS — the till: a walk-in sale, paid in cash, in cedis.
 *
 * The same counter a restaurant takes table orders at, for a sale with no
 * tab: a restaurant's takeaway, or a shop's stock. The items on the left
 * (categories, and a field that finds by name, SKU or barcode, so a scanner
 * typing a code and Enter rings it up), the cart on the right with the total
 * and the charge button that never scroll out of reach.
 *
 * What the server does (routes/businessOSPosRoutes.js, services/businessOS/
 * posOrderService.js), and so what the till offers:
 *   - GET /pos/settlement says whether it records a till sale at all; while it
 *     does not, nothing is charged here and the till says so;
 *   - every line is priced from the product's confirmed cedi price
 *     (`priceGhs`); an item without one is not sold here;
 *   - a product with tracked stock (`stockQty` not null) cannot be sold past
 *     what is left; a branch's own product (`locationId`) is not sold by a till
 *     that names no branch;
 *   - it is paid in cash, or by Azaman pay: the till shows a QR, the customer
 *     scans it with the Azaman app and pays from their cedi wallet. The
 *     settlement answer names the ways that are open (`methods`) and why the
 *     others are not (`why`); only the open ones are offered;
 *   - a scanned code the loaded items do not hold is asked of the server
 *     (GET /retail/products/lookup), so a shop with more items than the till
 *     loads still rings them up;
 *   - the receipt shows the server's own figures.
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
import { fmtCedi, fmtUsdcAsCedi, toNumber } from '@/lib/commerceMoney';
import { dismissLegacySale, legacySales, posOutbox } from '@/lib/posOutbox';
import { toast } from '@/lib/toast';
import { Button, Tag, Dialog, Empty, Skel, Input } from '@/components/instrument';
import OwnerOnlyRefusal from '@/components/OwnerOnlyRefusal';
import ItemTile, { productPhoto } from '@/components/counter/ItemTile';
import CategoryRail, { categoryWords } from '@/components/counter/CategoryRail';
import { useRoom } from '@/components/counter/useRoom';
import '@/styles/counter.css';
import { useCediRate } from '@/lib/CediRate';
import { getTypeConfig } from '@/lib/businessTypes';
import { TILL_SETTINGS_READ, lookupProduct, tillMethods, whyOff } from '@/lib/tillPay';
import TillCameraScan from '@/components/counter/TillCameraScan';
import QrSaleDialog from '@/components/counter/QrSaleDialog';
import TillSettingsDialog from '@/components/counter/TillSettingsDialog';
import {
  ShoppingCart, Plus, Minus, X, Trash2, Banknote, CheckCircle2, Printer, Search, ScanBarcode,
  WifiOff, Ban, CloudOff, AlertTriangle, ChevronDown, ChevronUp, Lock, QrCode, Camera, Settings2,
} from 'lucide-react';

// The till sells for cash, in cedis. A product's cedi price is the server's
// `priceGhs` (null when none is set); `priceUsdc` is its dollar price and is
// never shown here as cedis. An item with no cedi price cannot be rung up.
const fmt = (n) => { const v = toNumber(n); return v === null ? '—' : fmtCedi(v); };
const cediPrice = (product) => toNumber(product?.priceGhs);
// GET /api/business-os/tax-presets: the rights the server reads it for.
const TAX_READ = ['invoices.view', 'invoices.manage', 'settings.manage'];
/** The most of one item a sale may hold (posOrderService: an integer quantity, 1 to 50). */
const MOST = 50;
/**
 * An amount in cedis: a cedi sale as it is; one the server recorded in USDC
 * as its cedi value at `rate`, marked "≈"; one the server did not label is
 * not called cedis.
 */
const moneyText = (n, currency, rate = null) => {
  const v = toNumber(n);
  if (v === null) return '—';
  if (currency === 'GHS') return fmtCedi(v);
  if (currency === 'USDC') return fmtUsdcAsCedi(v, rate);
  return `${v.toFixed(2)} (currency not stated)`;
};
const when = (ms) => new Date(ms).toLocaleString('en-GH', { dateStyle: 'medium', timeStyle: 'short' });
/** A server's word ('CASH', 'food_beverage') as a person reads it. */
const asWords = (s) => {
  const words = String(s || '').replace(/_/g, ' ').toLowerCase();
  if (words === 'food beverage') return 'Food and beverage';
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** Stock the server keeps count of (`stockQty` null is not counted). */
const tracked = (product) => (Number.isInteger(product?.stockQty) ? product.stockQty : null);

/**
 * Whether the till can sell this product, and if not, why. In the order the
 * server checks: on sale, one of this till's (no branch), a cedi price, stock.
 */
export function tillSellable(product) {
  if (product?.isAvailable === false) return 'Sold out';
  if (product?.locationId) return 'Sold at one branch';
  if (cediPrice(product) === null) return 'No cedi price';
  const left = tracked(product);
  if (left !== null && left <= 0) return 'Out of stock';
  return null;
}

/** The most of this product one sale can hold: 50, or what is left of tracked stock. */
export const mostOf = (product) => {
  const left = tracked(product);
  return left === null ? MOST : Math.max(0, Math.min(MOST, left));
};

/** Every active product of the business: the server gives 50 at a time, newest first. */
async function wholeCatalog() {
  const all = [];
  let cursor;
  for (let page = 0; page < 20; page += 1) {
    const answer = await productsApi.list({ limit: 50, isActive: 'true', ...(cursor ? { cursor } : {}) });
    const rows = Array.isArray(answer) ? answer : (answer?.products || answer?.data || []);
    all.push(...rows);
    if (!answer?.hasMore || !answer?.nextCursor) break;
    cursor = answer.nextCursor;
  }
  return all;
}

const row = { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 };
const figure = { fontSize: 14, color: 'var(--text)', flex: 'none', whiteSpace: 'nowrap' };
const stepper = { width: 'var(--h-md)', height: 'var(--h-md)' };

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
  const { rate } = useCediRate();
  const now = new Date().toLocaleString('en-GH', { dateStyle: 'medium', timeStyle: 'short' });
  // The server's figures are in the server's currency. Its own lines are shown
  // when it sent them; otherwise the till's cedi prices, said to be the till's.
  const currency = order.amounts?.currency ?? null;
  const total = (n) => moneyText(n, currency, rate);
  const serverLines = order.amounts?.authoritative && Array.isArray(order.lines) && order.lines.length > 0 ? order.lines : null;
  return (
    // A receipt stays until the cashier is done with it: a tap beside it does not close it.
    <Dialog open onClose={() => {}} width={400} label="Receipt">
      <div style={{ display: 'grid', gap: 16 }}>
        <div style={{ textAlign: 'center', paddingBottom: 14, borderBottom: '1px solid var(--line)' }}>
          <div className="i-h2">{bizName || 'AZM POS'}</div>
          <div className="i-small" style={{ marginTop: 4 }}>{now}</div>
        </div>
        <div style={{ display: 'grid', gap: 8 }} data-testid="receipt-lines">
          {serverLines
            ? serverLines.map((line, i) => (
              <div key={`${line.productId}-${i}`} style={row}>
                <span className="i-text" style={{ minWidth: 0 }}><span className="i-num">{line.quantity}×</span> {line.name}</span>
                <span className="i-num" style={{ ...figure, fontWeight: 500, flex: 'none' }}>{total(line.lineTotal)}</span>
              </div>
            ))
            : order.items.map((item, i) => (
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
                ? 'This sale was recorded at its value in cedis at the current rate. The lines above are the till’s cedi prices.'
                : 'The server did not say which currency it recorded this sale in.'}
            </div>
          )}
        </div>
        <div style={{ display: 'grid', gap: 8 }}>
          <div style={row}><span className="i-muted">Payment</span><span className="i-strong" style={{ fontWeight: 500 }}>{order.paymentLabel || asWords(order.paymentMethod || 'cash')}</span></div>
          {order.paidBy && <div style={row}><span className="i-muted">Paid by</span><span className="i-strong" style={{ fontWeight: 500 }}>{order.paidBy}</span></div>}
          {order.orderRef && <div style={row}><span className="i-muted">Sale</span><span className="i-num">{order.orderRef}</span></div>}
          {!order.amounts?.authoritative && (
            <div style={row}>
              <span className="i-small" style={{ flex: 'none' }}>Offline sale</span>
              <span className="i-small" style={{ textAlign: 'right' }}>Totals are a local estimate, confirmed when the order syncs</span>
            </div>
          )}
          {order.cashGiven > 0 && order.amounts?.change != null && (
            <div style={{ ...row, padding: '12px 14px', borderRadius: 'var(--r4)', background: 'var(--surface-sunk)' }}>
              <span className="i-text">Change</span>
              <span className="i-num" data-testid="receipt-change" style={{ fontSize: 20, fontWeight: 600, color: 'var(--text)' }}>{total(order.amounts.change)}</span>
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

function PaymentModal({ total, ways, onClose, onConfirm, onQr, isLoading }) {
  const [method, setMethod] = useState(ways.cash ? 'CASH' : 'AZAMAN_QR');
  const [cashInput, setCashInput] = useState('');
  const [azmInput, setAzmInput] = useState('');
  const cashAmt = parseFloat(cashInput) || 0;
  const azmAmt = method === 'SPLIT' ? (parseFloat(azmInput) || 0) : (method === 'AZM' ? total : 0);
  const cashRequired = method === 'SPLIT' ? Math.max(0, total - azmAmt) : total;
  const change = (method === 'CASH' || method === 'SPLIT') ? Math.max(0, cashAmt - cashRequired) : 0;
  const canConfirm = method === 'AZAMAN_QR' || (method === 'CASH' && cashAmt >= total);
  // The ways the server takes a till sale now (GET /pos/settlement `methods`):
  // cash, and Azaman pay by QR from the customer's cedi wallet. AZM loyalty
  // value and a split are never offered: the server refuses them.
  const METHODS = [
    ways.cash && { id: 'CASH', label: 'Cash', icon: Banknote },
    ways.qr && { id: 'AZAMAN_QR', label: 'Azaman pay (QR)', icon: QrCode },
  ].filter(Boolean);
  const offWords = [
    !ways.cash && ways.known && whyOff('cash', ways.why.cash),
    !ways.qr && ways.known && ways.why.qr && whyOff('qr', ways.why.qr),
  ].filter(Boolean);
  const amountField = { height: 'var(--h-xl)', fontSize: 20, fontWeight: 600 };
  const chip = (on) => ({
    display: 'inline-flex', alignItems: 'center', gap: 8, flex: 'none', height: 'var(--h-lg)', padding: '0 16px',
    borderRadius: 'var(--rp)', cursor: 'pointer', whiteSpace: 'nowrap', font: '500 14px/1 var(--font)',
    border: `1px solid ${on ? 'var(--text)' : 'var(--line-firm)'}`,
    background: on ? 'var(--text)' : 'var(--surface)', color: on ? 'var(--surface)' : 'var(--text-2)',
  });
  return (
    <Dialog open onClose={onClose} title="Payment" width={440}>
      <div style={{ display: 'grid', gap: 20 }}>
        <div style={{ textAlign: 'center', padding: '12px 0', borderRadius: 'var(--r4)', background: 'var(--surface-sunk)' }}>
          <div className="i-small">Amount due</div>
          <div className="i-num" style={{ fontSize: 30, fontWeight: 600, lineHeight: 1.2, letterSpacing: '-0.02em', color: 'var(--text)', marginTop: 2 }}>{fmt(total)}</div>
          <div className="i-small" style={{ marginTop: 2 }}>The server works out the final total, with tax, when it records the sale.</div>
        </div>
        <div role="radiogroup" aria-label="How the customer pays" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {METHODS.map((opt) => {
            const Icon = opt.icon;
            return (
              <button key={opt.id} type="button" role="radio" aria-checked={method === opt.id} onClick={() => setMethod(opt.id)} style={chip(method === opt.id)}>
                <Icon size={16} strokeWidth={1.75} />{opt.label}
              </button>
            );
          })}
        </div>
        {offWords.length > 0 && (
          <div data-testid="pos-method-off" style={{ display: 'grid', gap: 4 }}>
            {offWords.map((w) => <p key={w} className="i-small" style={{ margin: 0 }}>{w}</p>)}
          </div>
        )}
        {method === 'AZAMAN_QR' && (
          <p className="i-small" style={{ margin: 0 }}>
            The till shows a QR for this amount. The customer scans it with the Azaman app and pays from their cedi wallet. Stock is taken when they pay.
          </p>
        )}
        {(method === 'CASH' || method === 'SPLIT') && (
          <div className="i-field">
            <label className="i-label" htmlFor="pos-cash-given">{method === 'SPLIT' ? 'Cash amount' : 'Cash given'}</label>
            <input id="pos-cash-given" className="i-input i-num" type="number" value={cashInput} onChange={e => setCashInput(e.target.value)}
              placeholder={cashRequired.toFixed(2)} style={amountField} />
            {change > 0 && (
              <div style={{ ...row, marginTop: 4, padding: '12px 14px', borderRadius: 'var(--r4)', background: 'var(--surface-sunk)' }}>
                <span className="i-text">Change, estimated</span>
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
          {method === 'AZAMAN_QR' ? (
            <Button variant="primary" size="lg" icon={QrCode} onClick={onQr} style={{ flex: 1 }}>Show the QR</Button>
          ) : (
            <Button variant="primary" size="lg" icon={CheckCircle2} busy={isLoading} disabled={!canConfirm}
              onClick={() => onConfirm({ method, cashGiven: cashAmt, azmAmount: azmAmt })} style={{ flex: 1 }}>
              Confirm payment
            </Button>
          )}
        </div>
      </div>
    </Dialog>
  );
}

export default function POS() {
  const { rate } = useCediRate();
  const { bizProfile, user } = useAuth();
  const { hasPermission } = usePermission();
  const qc = useQueryClient();
  const online = useOnlineStatus();
  const [frame, room] = useRoom();
  // The kind of business is read from `category`, the column the server sends (as the route guard reads it).
  const retail = getTypeConfig(bizProfile).type === 'RETAIL';
  // The offline queue of this business and this person only.
  const outbox = useMemo(() => posOutbox(bizProfile?.id, user?.id), [bizProfile?.id, user?.id]);
  const [cart, setCart] = useState([]);
  const [activeCategory, setActiveCategory] = useState('ALL');
  const [searchQ, setSearchQ] = useState('');
  const [showPayment, setShowPayment] = useState(false);
  const [completedOrder, setCompletedOrder] = useState(null);
  const [cartOpen, setCartOpen] = useState(false);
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
    queryFn: wholeCatalog,
    enabled: !isAdminView, // product catalog is owner-only — refused in admin view
    staleTime: 5 * 60_000,
  });

  // GET /api/business-os/pos/settlement (orders.manage): whether the server
  // records a till sale at all. Unknown (not asked, failed, or an older server
  // without the route) blocks nothing; a plain "no" does.
  const settlementQuery = useQuery({
    queryKey: ['pos-settlement'],
    queryFn: () => request('/api/business-os/pos/settlement'),
    enabled: canRing && !isAdminView,
    staleTime: 60_000,
    retry: false,
  });
  const tillClosed = settlementQuery.data?.available === false;
  const ways = tillMethods(settlementQuery.data);
  const canSeeTillSettings = !isAdminView && hasPermission(TILL_SETTINGS_READ);
  const [showSettings, setShowSettings] = useState(false);
  const [camera, setCamera] = useState(false);
  const [looking, setLooking] = useState(false);
  // An Azaman QR sale in progress: the cart it was started for and its key.
  const [qrSale, setQrSale] = useState(null);

  const categories = useMemo(() => {
    const counts = new Map();
    for (const p of productsData) counts.set(p.category || 'OTHER', (counts.get(p.category || 'OTHER') || 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [productsData]);

  const needle = searchQ.trim().toLowerCase();
  const visibleProducts = productsData.filter(p => {
    const inCat = activeCategory === 'ALL' || (p.category || 'OTHER') === activeCategory;
    const inSearch = !needle || p.name?.toLowerCase().includes(needle)
      || String(p.sku || '').toLowerCase() === needle || String(p.barcode || '').toLowerCase() === needle;
    return inCat && inSearch;
  });

  const addToCart = (product) => {
    const price = cediPrice(product);
    if (price === null || tillSellable(product)) return; // not sold at the till
    const most = mostOf(product);
    setCart(prev => {
      const existing = prev.find(i => i.id === product.id);
      if (existing) return prev.map(i => i.id === product.id ? { ...i, qty: Math.min(most, i.qty + 1) } : i);
      return [...prev, { id: product.id, name: product.name, price, qty: 1, most, photo: productPhoto(product) }];
    });
  };

  const updateQty = (id, delta) => setCart(prev => prev.map(i => i.id === id ? { ...i, qty: Math.max(0, Math.min(i.most ?? MOST, i.qty + delta)) } : i).filter(i => i.qty > 0));
  const clearCart = () => setCart([]);

  const ringUp = (hit) => {
    const why = tillSellable(hit);
    if (why) { toast.stop(`${hit.name}: ${why.toLowerCase()}`); return false; }
    addToCart(hit);
    setSearchQ('');
    return true;
  };

  // A code from the USB scanner or the camera. The loaded items are looked in
  // first; a code they do not hold (the till loads at most 1,000 items) is
  // asked of the server by barcode, then by SKU.
  const ringUpCode = async (code) => {
    const text = String(code || '').trim().toLowerCase();
    if (!text) return;
    const exact = productsData.filter((p) => String(p.barcode || '').toLowerCase() === text || String(p.sku || '').toLowerCase() === text);
    if (exact.length === 1) { ringUp(exact[0]); return; }
    setLooking(true);
    try {
      const found = await lookupProduct(code);
      if (found) ringUp(found);
      else toast.stop(`No item has the code ${String(code).trim()}`, { description: 'Check the code, or add the item with its barcode in Products.' });
    } catch (err) {
      toast.stop(err?.statusCode === 403 ? 'Looking up a code needs the right to see orders.' : 'The code could not be looked up just now.');
    } finally { setLooking(false); }
  };

  // A barcode scanner types the code and presses Enter: the one product whose
  // barcode or SKU it is goes in the cart, and the field is ready for the next.
  const onSearchKey = (e) => {
    if (e.key !== 'Enter' || !needle) return;
    e.preventDefault();
    const exact = productsData.filter((p) => String(p.barcode || '').toLowerCase() === needle || String(p.sku || '').toLowerCase() === needle);
    if (exact.length === 1) { ringUp(exact[0]); return; }
    if (visibleProducts.length === 1) { ringUp(visibleProducts[0]); return; }
    if (visibleProducts.length === 0) ringUpCode(searchQ);
  };
  const onCameraRead = useCallback((code) => { setCamera(false); ringUpCode(code); },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [productsData]);

  // The customer paid by Azaman: the receipt shows the server's own figures.
  const onQrPaid = (sale) => {
    setCompletedOrder({
      items: cart, lines: (sale.lines || []).map((l) => ({ productId: l.productId, name: l.name, quantity: l.quantity, lineTotal: l.lineTotalGhs })),
      amounts: {
        subtotal: sale.amountGhs != null && sale.taxGhs != null ? Number(sale.amountGhs) - Number(sale.taxGhs) : null,
        tax: sale.taxGhs != null ? Number(sale.taxGhs) : null, total: Number(sale.amountGhs), change: null, currency: 'GHS', authoritative: true,
      },
      paymentMethod: 'AZAMAN_QR', paymentLabel: 'Azaman pay', paidBy: sale.customerName || null, orderRef: sale.orderRef, cashGiven: 0, offline: false,
    });
    setQrSale(null); clearCart(); setCartOpen(false);
    qc.invalidateQueries({ queryKey: ['orders'] });
    qc.invalidateQueries({ queryKey: ['pos-products'] });
    toast.go(`Paid${sale.customerName ? ` by ${sale.customerName}` : ''}`);
  };

  // Tax is SERVER authority: the backend computes it from the business's
  // DEFAULT tax preset at order time. The pre-charge figure is an ESTIMATE
  // from the same configured preset; the receipt shows the server-computed
  // truth from the order response. Only people the server answers the presets
  // for ask; for the rest the tax is "at checkout", worked out by the server.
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
  // original order). The key is bound to the cart fingerprint: it survives
  // retries, changes only when the cart changes, and is cleared on success.
  const checkoutIntentRef = useRef(null);

  const placeOrderMutation = useMutation({
    mutationFn: async ({ method, cashGiven, azmAmount }) => {
      // The intent fingerprint covers EVERY client-controlled economic input
      // the backend folds into its POS idempotency fingerprint. The exact same
      // intent retries with the SAME key, replaying the original order safely.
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
      setCompletedOrder({
        items: cart, lines: data?.offline ? null : data?.lines, amounts,
        paymentMethod: vars.method, cashGiven: vars.cashGiven, offline: data?.offline || false,
      });
      clearCart(); setShowPayment(false); setCartOpen(false);
      qc.invalidateQueries({ queryKey: ['orders'] });
      // Stock moved with the sale: the counts on the items are asked for again.
      if (!data?.offline) qc.invalidateQueries({ queryKey: ['pos-products'] });
      if (!data?.offline) toast.go('Sale recorded');
    },
    onError: (err) => {
      // A definitive server answer means the order did NOT go through. No
      // HTTP answer (network drop, timeout) means the outcome is UNKNOWN —
      // the order may exist. The intent key is kept so a re-charge of the
      // same cart replays the original order instead of duplicating it.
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

  const itemCount = cart.reduce((s, i) => s + i.qty, 0);
  const folded = room === 'narrow' && !cartOpen && cart.length > 0;
  const lowAt = (p) => (Number.isInteger(p.lowStockThreshold) ? p.lowStockThreshold : 5);

  let items;
  if (loadingProducts) {
    items = <div className="pos-grid">{Array.from({ length: 12 }).map((_, i) => <Skel key={i} h={196} style={{ borderRadius: 'var(--r5)' }} />)}</div>;
  } else if (isAdminView) {
    items = <OwnerOnlyRefusal label="The product catalog (POS can only run for the business owner)" testId="pos-owner-only-products" />;
  } else if (productsError) {
    items = (
      <div data-testid="pos-products-failed" role="status" className="i-failed" style={{ height: '100%' }}>
        <span className="i-failed__icon">
          {productsError.statusCode === 403 ? <Ban size={22} strokeWidth={1.75} /> : <CloudOff size={22} strokeWidth={1.75} />}
        </span>
        <div className="i-failed__title">
          {productsError.statusCode === 403 ? (retail ? 'The products are not open to you' : 'The menu is not open to you') : (retail ? 'The products could not be loaded just now' : 'The menu could not be loaded just now')}
        </div>
        <div className="i-failed__body">
          {productsError.statusCode === 403
            ? 'Ringing up items needs the right to see the menu or the products. Ask the owner to add it in Settings, under Team Access.'
            : 'Nothing can be rung up until it loads. Refresh to try again.'}
        </div>
      </div>
    );
  } else if (visibleProducts.length === 0) {
    items = <Empty icon={ShoppingCart} title="No items found" body={productsData.length ? 'Try another word, code or category.' : 'Add products, with a cedi price, to sell them here.'} />;
  } else {
    items = (
      <div className="pos-grid">
        {visibleProducts.map(product => {
          const cartItem = cart.find(i => i.id === product.id);
          const price = cediPrice(product);
          const why = tillSellable(product);
          const left = tracked(product);
          return (
            <ItemTile key={product.id} product={product} hitTestId="pos-item" inertButton
              category={retail ? (product.sku ? `SKU ${product.sku}` : null) : categoryWords(product.category)}
              price={price === null ? '' : fmt(price)} quantity={cartItem?.qty || 0} why={why} most={mostOf(product)}
              counted="in the cart"
              note={left !== null && left > 0 ? (
                <span className="pos-item__stock i-num" data-low={left <= lowAt(product) ? '' : undefined}>{left} in stock</span>
              ) : null}
              onAdd={() => addToCart(product)} onLess={() => updateQty(product.id, -1)} />
          );
        })}
      </div>
    );
  }

  return (
    // The till fills its sheet beside the desk's lists: the items scroll beside
    // the cart. On a phone the page scrolls and the cart is held at the bottom.
    <div ref={frame} className="pos" data-size={room} data-testid="till">
      <h1 className="sr-only">Point of sale</h1>
      <div className="pos-tillbar">
        <div className="pos-menu__find pos-tillbar__find">
          <Input icon={retail ? ScanBarcode : Search} value={searchQ} onChange={e => setSearchQ(e.target.value)} onKeyDown={onSearchKey}
            placeholder={retail ? 'Scan a barcode, or find by name or SKU' : 'Search items…'} aria-label="Search items"
            style={{ height: 'var(--h-lg)', paddingRight: searchQ ? 44 : undefined }} />
          {searchQ && (
            <Button variant="ghost" size="sm" iconOnly icon={X} aria-label="Clear the search" onClick={() => setSearchQ('')}
              style={{ position: 'absolute', right: 6, top: '50%', translate: '0 -50%' }} />
          )}
        </div>
        {retail && (
          <Button variant="ghost" icon={Camera} iconOnly={room === 'narrow'} aria-label="Scan with the camera" busy={looking}
            onClick={() => setCamera((v) => !v)} aria-pressed={camera} disabled={isAdminView}>
            {room === 'narrow' ? null : 'Scan with the camera'}
          </Button>
        )}
        {canSeeTillSettings && (
          <Button variant="ghost" iconOnly icon={Settings2} aria-label="Till settings" onClick={() => setShowSettings(true)} />
        )}
        <span className="pos-tillbar__state">
          <Tag tone={online ? 'go' : 'hold'}>{online ? (syncing ? 'Syncing…' : 'Online') : 'Offline'}</Tag>
          {outboxCount > 0 && <Tag tone="hold">{outboxCount} queued</Tag>}
        </span>
      </div>
      {camera && <TillCameraScan onRead={onCameraRead} onClose={() => setCamera(false)} />}

      {tillClosed && (
        <div data-testid="pos-till-closed" role="status" className="i-banner i-banner--hold">
          <Lock size={18} strokeWidth={1.75} />
          <div className="i-banner__body">
            <span className="i-banner__title">This till cannot record a sale yet.</span>{' '}
            {ways.known && (ways.why.cash || ways.why.qr)
              ? <>{[whyOff('cash', ways.why.cash), whyOff('qr', ways.why.qr)].join(' ')} Do not take money for a sale rung up on this screen until it says otherwise.</>
              : <>Azaman's server is not taking till sales at the moment, so nothing is charged here. Do not take money for a sale rung up on this screen until it says otherwise.</>}
          </div>
        </div>
      )}
      {!tillClosed && ways.known && !ways.cash && (
        <div data-testid="pos-cash-off" role="status" className="i-banner i-banner--hold">
          <Banknote size={18} strokeWidth={1.75} />
          <div className="i-banner__body">
            <span className="i-banner__title">No cash at this till.</span>{' '}
            {whyOff('cash', ways.why.cash)} Customers pay with the Azaman app instead.
          </div>
        </div>
      )}

      {/* Queued sales the server refused for good, and sales queued before
          the update: never dropped or sent in silence. */}
      {(notRecorded.length > 0 || oldSales.length > 0) && (
        <div data-testid="pos-not-recorded" role="alert" className="i-banner i-banner--stop" style={{ maxHeight: '40%', overflowY: 'auto' }}>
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
                  {sale.receipt?.total != null ? ` · ${moneyText(sale.receipt.total, sale.receipt.currency || 'GHS', rate)} (the till's estimate)` : ''}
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

      <div className="pos-body">
        <section aria-label="Items" className="pos-menu">
          {room === 'wide'
            ? <div className="pos-menu__rail"><CategoryRail categories={loadingProducts || productsError ? [] : categories} total={loadingProducts || productsError || isAdminView ? null : productsData.length} value={activeCategory} onChange={setActiveCategory} /></div>
            : <div className="pos-menu__bar"><CategoryRail categories={loadingProducts || productsError ? [] : categories} total={loadingProducts || productsError || isAdminView ? null : productsData.length} value={activeCategory} onChange={setActiveCategory} /></div>}
          <div className="pos-menu__main">
            <div className="pos-menu__scroll">{items}</div>
          </div>
        </section>

        {/* The cart: a ticket that fills the height beside the items, or is held at the bottom on a phone. */}
        <aside aria-label="Cart" className="i-card pos-ticket" data-held={room === 'narrow' && cart.length > 0 ? '' : undefined}>
          <header className="pos-ticket__head">
            <div className="pos-ticket__title" style={{ alignItems: 'center' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <ShoppingCart size={18} strokeWidth={1.75} style={{ color: 'var(--text-2)' }} />
                <h2 className="i-h3">Cart</h2>
                {cart.length > 0 && <span className="i-count">{itemCount}</span>}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                {cart.length > 0 && room === 'narrow' && (
                  <Button variant="ghost" size="sm" icon={folded ? ChevronUp : ChevronDown} aria-expanded={!folded} onClick={() => setCartOpen((v) => !v)}>
                    {folded ? 'Show' : 'Fold'}
                  </Button>
                )}
                {cart.length > 0 && (
                  <Button variant="ghost" size="sm" icon={Trash2} onClick={clearCart}>Clear the cart</Button>
                )}
              </div>
            </div>
          </header>

          <div className="pos-ticket__scroll" hidden={folded}>
            {cart.length === 0 ? (
              room === 'narrow'
                ? <p className="i-small" style={{ margin: 0 }}>Nothing in the cart yet. Tap an item to add it here.</p>
                : <div style={{ margin: 'auto 0' }}><Empty icon={ShoppingCart} title="Nothing in the cart yet" body={retail ? 'Tap an item, or scan its barcode, to add it here.' : 'Tap an item to add it here.'} /></div>
            ) : (
              <div className="pos-ticket__lines" style={{ gap: 14 }}>
                {cart.map(item => (
                  <div key={item.id} style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
                    <div style={{ width: 44, height: 44, flex: 'none', borderRadius: 'var(--r3)', overflow: 'hidden', display: 'grid', placeItems: 'center', background: 'var(--surface-sunk)' }}>
                      {item.photo
                        ? <img src={item.photo.src} alt="" style={{ width: item.photo.cutout ? '84%' : '100%', height: item.photo.cutout ? '84%' : '100%', objectFit: item.photo.cutout ? 'contain' : 'cover' }} />
                        : <span className="pos-item__mono" style={{ fontSize: 13 }} aria-hidden>{item.name.slice(0, 2).toUpperCase()}</span>}
                    </div>
                    <div style={{ flex: 1, minWidth: 0, display: 'grid', gap: 6 }}>
                      <div style={row}>
                        <span style={{ font: '500 14px/1.35 var(--font)', color: 'var(--text)', minWidth: 0, overflowWrap: 'anywhere' }}>{item.name}</span>
                        <span className="i-num" style={{ ...figure, fontWeight: 600 }}>{fmt(item.price * item.qty)}</span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <span className="i-small i-num">{fmt(item.price)} each</span>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flex: 'none' }}>
                          <Button iconOnly icon={Minus} aria-label={`One fewer ${item.name}`} onClick={() => updateQty(item.id, -1)} style={stepper} />
                          <span className="i-num" style={{ minWidth: 26, textAlign: 'center', fontSize: 15, fontWeight: 600, color: 'var(--text)' }}>{item.qty}</span>
                          <Button iconOnly icon={Plus} aria-label={`One more ${item.name}`} disabled={item.qty >= (item.most ?? MOST)} onClick={() => updateQty(item.id, 1)} style={stepper} />
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {cart.length > 0 && (
            <footer className="pos-ticket__foot">
              <div className="pos-ticket__row"><span className="i-text">Subtotal</span><span className="pos-ticket__fig i-num">{fmt(subtotal)}</span></div>
              <div className="pos-ticket__row"><span className="i-text">{taxRow}</span><span className="pos-ticket__fig i-num">{taxEstimate == null ? 'at checkout' : fmt(taxEstimate)}</span></div>
              <div className="pos-ticket__due">
                <span className="i-h3">Total</span>
                <span className="pos-ticket__due-fig i-num">{fmt(total)}</span>
              </div>
              <Button variant="primary" size="lg" icon={ways.cash || !ways.qr ? Banknote : QrCode} onClick={() => setShowPayment(true)} disabled={!canRing || tillClosed} style={{ width: '100%' }}>
                Charge {fmt(total)}
              </Button>
              {!canRing && <p className="i-small" style={{ margin: 0 }}>Taking payment needs the right to manage orders.</p>}
              {!online && (
                <p className="i-small" style={{ margin: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, color: 'var(--hold)' }}>
                  <WifiOff size={14} strokeWidth={1.75} /> Order will be queued offline
                </p>
              )}
            </footer>
          )}
        </aside>
      </div>

      {showPayment && (
        <PaymentModal total={total} ways={ways} onClose={() => setShowPayment(false)}
          onQr={() => {
            if (!online) { toast.stop('Azaman pay needs a connection. Take cash, or wait until the till is online.'); return; }
            setShowPayment(false);
            setQrSale({ items: cart.map((i) => ({ productId: i.id, quantity: i.qty })), key: crypto.randomUUID() });
          }}
          onConfirm={(payData) => placeOrderMutation.mutate(payData)} isLoading={placeOrderMutation.isPending} />
      )}
      {qrSale && (
        <QrSaleDialog items={qrSale.items} idempotencyKey={qrSale.key} onPaid={onQrPaid} onClose={() => setQrSale(null)} />
      )}
      {showSettings && <TillSettingsDialog onClose={() => setShowSettings(false)} />}
      {completedOrder && (
        <ReceiptModal order={completedOrder} bizName={bizProfile?.businessName} onClose={() => setCompletedOrder(null)} />
      )}
    </div>
  );
}

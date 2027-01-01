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
 *   - an item with a size, a type or extras is sold with what was chosen
 *     (`selection`), at the price of that choice; the server refuses a sale
 *     that leaves out a size that must be chosen;
 *   - a product with tracked stock (`stockQty` not null) cannot be sold past
 *     what is left, of its size when sizes are counted. An outlet can sell its
 *     own items as well as those shared by all the outlets.
 *   - cash is the only way to pay; the receipt shows the server's own figures;
 *   - the customer may watch the cart on their own phone and keep the receipt there
 *     (hooks/useLiveBasket.js); a sale never waits for that phone.
 */
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { QRCodeCanvas } from 'qrcode.react';
import { useDeviceScans } from '@/hooks/useDeviceScans';
import { useLiveBasket } from '@/hooks/useLiveBasket';
import { productsFor } from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';
import { businessTypeOf } from '@/lib/capabilities';
import { usePermission } from '@/hooks/usePermission';
import { request } from '@/lib/apiCore';
import { workplaceRequest } from '@/lib/workplaceRequest';
import { estimateTax as lineTax } from '@/lib/counterModel';
import { bookingOpsApi } from '@/lib/marketplaceApi';
import {
  checkoutIntentFingerprint, resolveIntentKey, taxRowLabel, receiptAmounts, isUnknownOutcome,
} from '@/lib/posCheckout';
import { cashSuggestions } from '@/lib/cashAmounts';
export { cashSuggestions };
import { fmtCedi, toNumber } from '@/lib/commerceMoney';
import {
  findByCode, loadCatalog, nameMatches, outletProducts, refreshDue, searchProducts, takeSold,
} from '@/lib/posCatalog';
import {
  choiceWords, choicesOf, countedGroup, leftWith, lineKey, openGroup, priceWith,
} from '@/lib/itemChoices';
import { dismissLegacySale, legacySales, posOutbox } from '@/lib/posOutbox';
import { isAzamanNumber, isCustomerQr, saleItems } from '@/lib/tillLive';
import { safeUrl } from '@/lib/safeUrl';
import { toast } from '@/lib/toast';
import { UndoSaleDialog } from '@/components/shop/OrderTrouble';
import { Button, Tag, Dialog, Empty, Skel, Input, Textarea } from '@/components/instrument';
import { checkSerials, serialIntent, serialPlan } from '@/lib/tillSerials';
import OwnerOnlyRefusal from '@/components/OwnerOnlyRefusal';
import ChooseOptions from '@/components/counter/ChooseOptions';
import CustomerPhone from '@/components/counter/CustomerPhone';
import ItemTile, { productPhoto } from '@/components/counter/ItemTile';
import TicketLine from '@/components/counter/TicketLine';
import CategoryRail from '@/components/counter/CategoryRail';
import { useMenuGroups } from '@/hooks/useMenuGroups';
import { useRoom } from '@/components/counter/useRoom';
import '@/styles/counter.css';
import {
  ShoppingCart, Plus, Minus, X, Trash2, Banknote, CheckCircle2, Printer, Search, ScanBarcode,
  WifiOff, Smartphone, Ban, CloudOff, AlertTriangle, ChevronDown, ChevronUp, Lock, RotateCcw,
} from '@/components/icons';

// The till sells for cash, in cedis. A product's cedi price is the server's
// `priceGhs` (null when none is set); `priceUsdc` is its dollar price and is
// never shown here as cedis. An item with no cedi price cannot be rung up.
const fmt = (n) => { const v = toNumber(n); return v === null ? '—' : fmtCedi(v); };
const cediPrice = (product) => toNumber(product?.priceGhs);
// GET /api/business-os/tax-presets: the rights the server reads it for.
const TAX_READ = ['invoices.view', 'invoices.manage', 'settings.manage'];
/** The most of one item a sale may hold (posOrderService: an integer quantity, 1 to 50). */
const MOST = 50;
/** The items drawn at once: a shop of thousands stays quick to type in. */
const SHOWN = 120;
const NO_PRODUCTS = [];
/**
 * An amount in cedis: a cedi sale as it is. One the server recorded in
 * another currency has no cedi figure here and is a dash; the portal never
 * converts. One the server did not label is not called cedis.
 */
const moneyText = (n, currency) => {
  const v = toNumber(n);
  if (v === null) return '—';
  if (currency === 'GHS') return fmtCedi(v);
  if (currency === 'USDC') return '—';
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
 * server checks: on sale, shared or at the selected outlet, a cedi price, stock.
 */
export function tillSellable(product, locationId) {
  if (product?.isAvailable === false) return 'Sold out';
  if (product?.locationId && product.locationId !== locationId) return 'Sold at one branch';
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

/**
 * The most this line can hold beside the other lines of the cart: two sizes of
 * one shirt share the shirt's count, or each has its own when sizes are counted.
 */
export function mostOfLine(product, line, cart) {
  const left = leftWith(product, line.selection);
  if (left === null) return MOST;
  const group = countedGroup(product);
  const others = (cart || []).filter((l) => l.id === product.id && keyOf(l) !== keyOf(line)
    && (!group || l.selection?.[group] === line.selection?.[group]));
  return Math.max(0, Math.min(MOST, left - others.reduce((sum, l) => sum + l.qty, 0)));
}

/** A cart line's own name: the item, or the item with its choices. */
const keyOf = (line) => line.key ?? line.id;

/** What one costs with its choices, in cedis; null when a choice has no cedi price. */
const priceOfLine = (product, selection) => {
  const pesewas = priceWith(product, selection, toPesewas(cediPrice(product)));
  return pesewas === null ? null : pesewas / 100;
};

/**
 * Cash is counted in whole pesewas, as the server counts it (an exact
 * decimal, at most two places): adding cedi floats can make GH₵ 0.30 handed
 * over for a GH₵ 0.30 sale look short.
 */
const toPesewas = (n) => { const v = toNumber(n); return v === null ? null : Math.round(v * 100); };

/**
 * What the cashier typed as cash given, in pesewas. Null for an empty field
 * or for anything that is not a cedi amount the server takes (negative, more
 * than two decimal places, a word).
 */
export function cashPesewas(text) {
  const typed = String(text ?? '').trim().replace(/,/g, '');
  if (!/^(\d+(\.\d{0,2})?|\.\d{1,2})$/.test(typed)) return null;
  return Math.round(parseFloat(typed) * 100);
}

/**
 * The cash check of a sale: what is due and given, in pesewas, and the change
 * or the shortfall. `given` is null while nothing usable is typed, and
 * `invalid` says something was typed that is not a cedi amount.
 */
export function cashCheck(text, total) {
  const due = toPesewas(total);
  const given = cashPesewas(text);
  const invalid = String(text ?? '').trim() !== '' && given === null;
  if (due === null || given === null) return { due, given, invalid, enough: false, change: null, short: null };
  const enough = given >= due;
  return { due, given, invalid, enough, change: enough ? given - due : null, short: enough ? null : due - given };
}


/**
 * The cart checked against the catalogue as the server last sent it: a line
 * whose product is gone or can no longer be sold here is taken off, a price
 * or the stock left is brought up to date. Returns the new cart and, in
 * words, what changed (empty when nothing did). A catalogue that did not all
 * arrive (`complete` false) says nothing about a product it lacks: that line
 * stays as it is.
 */
export function reconcileCart(cart, catalog, { complete = true, locationId } = {}) {
  const byId = new Map((catalog || []).map((p) => [p.id, p]));
  const notes = [];
  const next = [];
  for (const line of cart || []) {
    const product = byId.get(line.id);
    if (!product && !complete) { next.push(line); continue; }
    // The lines kept so far count first, so two sizes cannot share the last one.
    const most = product ? mostOfLine(product, line, next) : 0;
    const price = product ? priceOfLine(product, line.selection) : null;
    const why = product ? tillSellable(product, locationId) : 'No longer listed';
    const what = line.choices ? `${line.name} (${line.choices})` : line.name;
    const gone = why || (openGroup(product, line.selection) ? 'Its choices changed' : null)
      || (price === null ? 'No cedi price' : null) || (most <= 0 ? 'Out of stock' : null);
    if (gone) { notes.push(`${what} was taken off: ${gone.toLowerCase()}`); continue; }
    const qty = Math.min(line.qty, most);
    if (price !== line.price) notes.push(`${what} is now ${fmt(price)} each`);
    if (qty < line.qty) notes.push(`Only ${most} ${what} left`);
    // A later incomplete response cannot silently turn a tracked line into an ordinary sale.
    const needsUnits = product.serialRequired === true && !line.serialRequired;
    const same = price === line.price && most === line.most && qty === line.qty && product.name === line.name && !needsUnits;
    next.push(same ? line : { ...line, name: product.name, price, most, qty, ...(needsUnits ? { serialRequired: true } : {}) });
  }
  const changed = next.length !== (cart || []).length || next.some((line, i) => line !== cart[i]);
  return { cart: changed ? next : cart, notes };
}

const row = { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 };
const figure = { fontSize: 14, color: 'var(--text)', flex: 'none', whiteSpace: 'nowrap' };

function useOnlineStatus() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true); const off = () => setOnline(false);
    window.addEventListener('online', on); window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  return online;
}

/**
 * Where this sale's receipt is: on the phone of the customer who watched it, or
 * behind a code anybody at the counter can scan to keep it. No paper is needed.
 */
function ReceiptOnPhone({ receipt }) {
  const link = safeUrl(receipt?.url);
  if (receipt?.kept) {
    return (
      <p className="i-text" data-testid="receipt-kept" style={{ margin: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
        <Smartphone size={18} strokeWidth={1.75} style={{ flex: 'none', color: 'var(--go)' }} />
        The receipt is on {receipt.name ? `${receipt.name}'s` : 'the customer\u2019s'} phone
      </p>
    );
  }
  if (!link) return null;
  return (
    <div data-testid="receipt-code" style={{ display: 'grid', justifyItems: 'center', gap: 10 }}>
      {/* A QR code is read on white whatever the theme. */}
      <div role="img" aria-label="Code for this receipt" style={{ padding: 10, borderRadius: 'var(--r3)', border: '1px solid var(--line)', background: '#ffffff', lineHeight: 0 }}>
        <QRCodeCanvas value={link} size={148} bgColor="#ffffff" fgColor="#0a0a12" level="M" />
      </div>
      <span className="i-small" style={{ textAlign: 'center' }}>The customer scans this to keep the receipt</span>
    </div>
  );
}

export function ReceiptModal({ order, bizName, onClose, onTakeBack }) {
  // The time of the sale, not of each redraw: a receipt open for a minute keeps its time.
  const [openedAt] = useState(() => Date.now());
  const now = when(order.at ?? openedAt);
  // The server's figures are in the server's currency. Its own lines are shown
  // when it sent them; otherwise the till's cedi prices, said to be the till's.
  const currency = order.amounts?.currency ?? null;
  const total = (n) => moneyText(n, currency);
  const serverLines = order.amounts?.authoritative && Array.isArray(order.lines) && order.lines.length > 0 ? order.lines : null;
  return (
    // A receipt stays until the cashier is done with it: a tap beside it does not close it.
    <Dialog open onClose={() => {}} width={400} label="Receipt">
      <div style={{ display: 'grid', gap: 16 }}>
        <div style={{ textAlign: 'center', paddingBottom: 14, borderBottom: '1px solid var(--line)' }}>
          <div className="i-h2">{bizName || 'AZM POS'}</div>
          <div className="i-small" style={{ marginTop: 4 }}>{now}</div>
          {order.reference && <div className="i-num">Receipt {order.reference}</div>}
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
                <span className="i-text" style={{ minWidth: 0 }}><span className="i-num">{item.qty}×</span> {item.name}{item.choices ? ` (${item.choices})` : ''}</span>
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
                ? 'Azaman recorded this sale in a currency other than cedis and sent no cedi figure, so its amounts show a dash. The lines above are the till’s cedi prices.'
                : 'Azaman did not say which currency it recorded this sale in.'}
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
        <ReceiptOnPhone receipt={order.receipt} />
        <div style={{ display: 'flex', gap: 8 }}>
          <Button size="lg" icon={Printer} onClick={() => window.print()} style={{ flex: 1 }}>Print</Button>
          <Button variant="primary" size="lg" icon={CheckCircle2} onClick={onClose} style={{ flex: 1 }}>Done</Button>
        </div>
        {onTakeBack && <Button variant="ghost" size="sm" onClick={onTakeBack}>Something wrong? Take this sale back</Button>}
      </div>
    </Dialog>
  );
}

export function PaymentModal({ total, taxUnknown = false, onClose, onConfirm, isLoading, units = { lines: [] }, online = true }) {
  const [drafts, setDrafts] = useState({});
  const review = checkSerials(units, drafts);
  const problem = !online && units.lines.length ? 'Connect to the internet to check serial numbers.' : review.problem;
  const [method, setMethod] = useState('CASH');
  const [cashInput, setCashInput] = useState('');
  // The server takes cash only: AZM is loyalty value, not money it can settle
  // a sale in, so "AZM Balance" and "Split" are refused every time
  // (services/businessOS/posOrderService.js). They are not offered, and
  // nothing but cash is ever sent.
  const METHODS = [
    { id: 'CASH', label: 'Cash', icon: Banknote },
  ];
  // Counted in pesewas, as the server counts it: never short by a float's rounding.
  const check = cashCheck(cashInput, total);
  const canConfirm = method === 'CASH' && check.enough && !isLoading && !problem;
  const quick = cashSuggestions(check.due);
  const confirm = () => { if (canConfirm) onConfirm({ method, cashGiven: check.given / 100, ...(review.sets.length ? { sets: review.sets } : {}) }); };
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
          <div className="i-small" style={{ marginTop: 2 }}>
            {taxUnknown
              ? 'Tax could not be estimated here: Azaman adds it when it records the sale, and refuses the sale if the cash does not cover the total with tax.'
              : 'Azaman works out the final total, with tax, when it records the sale.'}
          </div>
        </div>
        {units.lines.map(({ index, name, qty, choices }) => (
          <Textarea key={index} label={`Serial numbers for ${name}${choices ? ' · ' + choices : ''}`}
            rows={Math.min(4, Math.max(2, qty))} disabled={isLoading} autoComplete="off" autoCapitalize="none" spellCheck={false}
            hint={`Read ${qty === 1 ? 'the number on the unit' : 'all ' + qty + ' units'}. Enter one per line. Only staff can see these numbers.`}
            value={drafts[index] ?? ''} onChange={e => setDrafts({ ...drafts, [index]: e.target.value })} />
        ))}
        {problem && <div role="alert" className="i-small" style={{ color: 'var(--stop)' }}>{problem}</div>}
        <div role="group" aria-label="Way to pay" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {METHODS.map((opt) => {
            const Icon = opt.icon;
            return (
              <button key={opt.id} type="button" aria-pressed={method === opt.id} onClick={() => setMethod(opt.id)} style={chip(method === opt.id)}>
                <Icon size={16} strokeWidth={1.75} />{opt.label}
              </button>
            );
          })}
        </div>
        <form className="i-field" onSubmit={(e) => { e.preventDefault(); confirm(); }}>
          <label className="i-label" htmlFor="pos-cash-given">Cash given</label>
          <input id="pos-cash-given" className="i-input i-num" type="number" inputMode="decimal" min="0" step="0.01"
            value={cashInput} onChange={e => setCashInput(e.target.value)} autoFocus
            aria-invalid={check.invalid || (check.short != null) ? true : undefined} aria-describedby="pos-cash-state"
            placeholder={check.due == null ? '' : (check.due / 100).toFixed(2)} style={amountField} />
          {quick.length > 0 && (
            <div role="group" aria-label="Quick cash amounts" className="pos-pay__quick">
              {quick.map((p, i) => (
                <button key={p} type="button" className="pos-pay__amount i-num" aria-pressed={check.given === p}
                  onClick={() => setCashInput((p / 100).toFixed(2))}>
                  {i === 0 && !taxUnknown ? `Exact ${fmt(p / 100)}` : fmt(p / 100)}
                </button>
              ))}
            </div>
          )}
          {/* What the cash comes to, said as it changes. */}
          <div id="pos-cash-state" role="status" aria-live="polite" data-testid="pos-cash-state">
            {check.invalid && <p className="i-small" style={{ margin: '4px 0 0', color: 'var(--stop)' }}>Type the cash in cedis, with at most two decimal places.</p>}
            {check.short != null && <p className="i-small" style={{ margin: '4px 0 0', color: 'var(--stop)' }}>Short by {fmt(check.short / 100)}</p>}
            {check.change != null && (
              <div style={{ ...row, marginTop: 4, padding: '12px 14px', borderRadius: 'var(--r4)', background: 'var(--surface-sunk)' }}>
                <span className="i-text">{taxUnknown ? 'Change, before tax' : 'Change, estimated'}</span>
                <span className="i-num" data-testid="pos-change-estimate" style={{ fontSize: 20, fontWeight: 600, color: 'var(--text)' }}>{fmt(check.change / 100)}</span>
              </div>
            )}
          </div>
        </form>
        <div style={{ display: 'flex', gap: 8 }}>
          <Button variant="ghost" size="lg" onClick={onClose} disabled={isLoading}>Cancel</Button>
          <Button variant="primary" size="lg" icon={CheckCircle2} busy={isLoading} disabled={!canConfirm}
            onClick={confirm} style={{ flex: 1 }}>
            Confirm payment
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

// Each default is rounded separately by the checkout service.
export function tillTax(subtotal, rules) {
  const cents = toPesewas(subtotal);
  if (!Array.isArray(rules) || !Number.isSafeInteger(cents) || cents < 0) return null;
  let sum = 0n;
  for (const rule of rules) {
    if (!rule || typeof rule.value !== 'string' && typeof rule.value !== 'number') return null;
    const amount = lineTax(BigInt(cents), rule);
    if (amount === null) return null;
    sum += amount;
  }
  return Number.isSafeInteger(Number(sum)) ? Number(sum) / 100 : null;
}

export default function POS() {
  const { bizProfile, user, isAdminView } = useAuth();
  // A different cashier or business never inherits an outlet or a late sale response.
  return <Till key={JSON.stringify([bizProfile?.id, user?.id, isAdminView])} />;
}

function Till() {
  const { bizProfile, user, isAdminView } = useAuth();
  const { hasPermission, canUseTill, isOwner } = usePermission();
  const qc = useQueryClient();
  const online = useOnlineStatus();
  const [frame, room] = useRoom();
  const retail = ['RETAIL', 'FUEL'].includes(businessTypeOf(bizProfile));
  // A shop rings up a cart of products; a restaurant takes an order from its menu.
  const say = retail
    ? { basket: 'Cart', clear: 'Clear the cart', counted: 'in the cart', find: 'Scan a barcode, or find by name or SKU', emptyBody: 'Tap an item, or scan its barcode, to add it here.', noItems: 'Add products, with a cedi price, to sell them here.' }
    : { basket: 'Order', clear: 'Clear the order', counted: 'on the order', find: 'Search the menu', emptyBody: 'Tap a dish to add it here.', noItems: 'Add dishes, with a cedi price, to the menu to sell them here.' };
  // The offline queue of this business and this person only.
  const outbox = useMemo(() => posOutbox(bizProfile?.id, user?.id), [bizProfile?.id, user?.id]);
  const [cart, setCart] = useState([]);
  const send = useMemo(() => workplaceRequest(request, bizProfile?.id), [bizProfile?.id]);
  const [activeCategory, setActiveCategory] = useState('ALL');
  const [searchQ, setSearchQ] = useState('');
  const [shown, setShown] = useState(SHOWN);
  const [showPayment, setShowPayment] = useState(false);
  const [completedOrder, setCompletedOrder] = useState(null);
  const [takingBack, setTakingBack] = useState(null);
  const [choosing, setChoosing] = useState(null);   // the item whose size or extras are being asked for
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
  const canRing = hasPermission('orders.manage', '/pos');
  const shop = businessTypeOf(bizProfile) === 'RETAIL';
  const [outlet, setOutlet] = useState('');
  const settlementQuery = useQuery({
    queryKey: ['pos-settlement', bizProfile?.id, 'tax', user?.id, shop],
    queryFn: () => send('/api/business-os/pos/settlement?includeTax=1' + (shop ? '&includeBranches=1' : '')),
    enabled: canRing && !isAdminView,
    placeholderData: () => undefined,
    staleTime: 60_000,
    retry: false,
  });
  const terms = settlementQuery.data;
  const tillClosed = terms?.available === false;
  const branches = shop && terms?.success && Array.isArray(terms.branches)
    ? terms.branches.filter(b => typeof b?.id === 'string' && b.id.trim() && typeof b.label === 'string' && b.label.trim())
    : [];
  const selected = branches.find(b => b.id === outlet);
  const locationId = selected?.id;
  // Older tills have no branch picker. A required or withdrawn selection must
  // never fall back to selling against the whole business.
  const scopedStaff = shop && !isOwner && canUseTill === true;
  const denied = shop && (!canRing || [401, 403].includes(settlementQuery.error?.statusCode)
    || (scopedStaff && (terms?.success !== true || !Array.isArray(terms.branches) || typeof terms.branchRequired !== 'boolean')));
  const awaitingScope = shop && canRing && settlementQuery.isPending && !isAdminView;
  const needsBranch = shop && !selected && (terms?.branchRequired === true || !!outlet);
  const blocked = denied || needsBranch || awaitingScope;
  const live = useLiveBasket(cart, bizProfile?.id, locationId);

  // A lost answer can follow a committed sale. Keep the same key for retries,
  // both at the till and when replaying a queued sale.
  const recordSale = async (payload) => {
    let answer;
    try {
      answer = await send('/api/business-os/pos/order', { method: 'POST', body: JSON.stringify(payload) });
    } catch (err) {
      if (err?.statusCode >= 500 || err?.statusCode === 408) throw new Error('Sale not confirmed');
      throw err;
    }
    const order = answer?.order;
    const expectedUnits = payload.items?.reduce((n, item) => n + (item.serialNumbers?.length || 0), 0) ?? 0;
    if ((answer?.serialUnitCount ?? 0) !== expectedUnits || answer?.success !== true || !order?.id || order.status !== 'COMPLETED'
        || order.businessProfileId !== bizProfile?.id || order.idempotencyKey !== payload.idempotencyKey
        || (payload.locationId && payload.locationId !== order.locationId)) {
      throw new Error('Sale not confirmed');
    }
    return answer;
  };

  const refreshOutbox = useCallback(() => {
    setOutboxCount(outbox.queued().length);
    setNotRecorded(outbox.notRecorded());
    setOldSales(legacySales());
  }, [outbox]);
  useEffect(() => { refreshOutbox(); }, [refreshOutbox]);

  // One business's catalogue: a person who switches business never sees the last one's.
  const serialCatalog = shop && typeof terms?.serialSaleReady === 'boolean';
  const useTillCatalog = !!locationId || scopedStaff || serialCatalog;
  const catalogKey = ['pos-products', bizProfile?.id, user?.id, locationId ?? null, useTillCatalog, serialCatalog];
  const {
    data: catalog, isLoading: loadingProducts, isFetching: fetchingProducts, error: productsError,
    dataUpdatedAt: catalogAt, refetch: refetchProducts,
  } = useQuery({
    queryKey: catalogKey,
    placeholderData: () => undefined,
    queryFn: async ({ signal }) => {
      const held = () => qc.getQueryData(catalogKey);
      const list = useTillCatalog ? outletProducts(send, locationId) : productsFor(bizProfile?.id).list;
      const answer = await loadCatalog(list, {
        signal,
        // The first time, items can be sold as they arrive.
        onProgress: (soFar) => {
          if (!held()?.complete && soFar.products.length > (held()?.products.length ?? 0)) qc.setQueryData(catalogKey, soFar);
        },
      });
      // Part of a catalogue never replaces a whole one: that one is kept, and said to be the earlier one.
      if (!answer.complete && held()?.complete) throw new Error('The catalogue did not all arrive.');
      return answer;
    },
    enabled: !isAdminView && !blocked,
    staleTime: 5 * 60_000,
  });
  const productsData = blocked ? NO_PRODUCTS : catalog?.products ?? NO_PRODUCTS;
  const partial = catalog?.complete === false;
  // A refresh that failed leaves the items that were there; a refusal does not.
  const productsFailed = Boolean(productsError) && (!catalog || [401, 403].includes(productsError.statusCode));

  /** The stock after a sale the server recorded, without asking for a long catalogue each time. */
  const refreshAfterSale = (sold) => {
    // Shared stock also appears in the other outlets' cached catalogues.
    if (shop) qc.invalidateQueries({ queryKey: catalogKey.slice(0, 3), type: 'inactive' });
    const state = qc.getQueryState(catalogKey);
    // A read started before the sale must not overwrite its stock update.
    const interrupted = state?.fetchStatus === 'fetching';
    if (interrupted) qc.cancelQueries({ queryKey: catalogKey, exact: true }, { revert: false, silent: true });
    if (sold && state?.data) {
      // The age stays that of the server's own answer.
      qc.setQueryData(catalogKey, takeSold(state.data, sold), { updatedAt: state.dataUpdatedAt });
    }
    if (interrupted || !sold || state?.error || refreshDue(state?.data, Date.now() - (state?.dataUpdatedAt ?? 0))) qc.invalidateQueries({ queryKey: catalogKey });
  };

  const { groups: categories, keyOf: kindOf, labelOf, nameOf } = useMenuGroups(productsData, { businessId: bizProfile?.id, enabled: !isAdminView && productsData.length > 0 });

  const needle = searchQ.trim();
  const found = useMemo(() => searchProducts(productsData, needle), [productsData, needle]);
  const visibleProducts = useMemo(
    () => (activeCategory === 'ALL' ? found : found.filter((p) => kindOf(p) === activeCategory)),
    [found, activeCategory, kindOf],
  );
  useEffect(() => { setShown(SHOWN); }, [needle, activeCategory]);
  /** Why a code or word found nothing: never "no such item" about items that are not here. */
  const notFound = (text) => {
    if (loadingProducts) return `The items are still loading. Try ${text} again in a moment.`;
    if (!catalog || productsFailed) return `${text} could not be looked up: the items are not loaded.`;
    if (partial) return `${text} is not among the ${productsData.length} items loaded so far.`;
    return null;
  };

  // While the payment is open the cart is what is being paid for: nothing is
  // added or taken away (a paired phone's scan included) until it is done.
  const locked = showPayment;
  const outletLocked = !!(cart.length || choosing || locked || completedOrder || takingBack || live.basket || live.connecting);
  const cartRef = useRef(cart);
  cartRef.current = cart;

  /**
   * Adds one, or asks for its size and extras first. Returns why it was not
   * added, in words, or null when it was (or the question is on the screen).
   */
  const addToCart = (product, selection) => {
    if (locked) return 'finish the payment first';
    if (blocked || productsFailed) return 'check access to this till first';
    const why = tillSellable(product, locationId);
    if (why) return why.toLowerCase();
    if (selection === undefined && choicesOf(product).length > 0) { setChoosing(product); return null; }
    const line = { id: product.id, selection: selection || undefined };
    const key = lineKey(product.id, selection);
    line.key = key;
    const price = priceOfLine(product, selection);
    if (price === null) return 'no cedi price for that choice';
    const now = cartRef.current;
    const most = mostOfLine(product, line, now);
    const existing = now.find(i => keyOf(i) === key);
    if ((existing?.qty ?? 0) >= most) {
      if (most <= 0) return `none left, all ${say.counted}`;
      return most < MOST ? `only ${most} left, all ${say.counted}` : `${MOST} is the most one sale can hold`;
    }
    const next = existing
      ? now.map(i => keyOf(i) === key ? { ...i, qty: i.qty + 1, most } : i)
      : [...now, {
        id: product.id, key, name: product.name, price, qty: 1, most, photo: productPhoto(product),
        ...(product.serialRequired === true ? { serialRequired: true } : {}),
        ...(selection ? { selection, choices: choiceWords(selection) } : {}),
      }];
    // Two scans can arrive before the screen is drawn again: the second counts on the first.
    cartRef.current = next;
    setCart(next);
    return null;
  };

  const updateQty = (key, delta) => !locked && setCart(prev => prev.map((i) => {
    if (keyOf(i) !== key) return i;
    const product = productsData.find((p) => p.id === i.id);
    const most = product ? mostOfLine(product, i, prev) : i.most ?? MOST;
    return { ...i, most, qty: Math.max(0, Math.min(most, i.qty + delta)) };
  }).filter(i => i.qty > 0));
  /** One fewer from the item's tile: the last one put in, when it is there in more than one size. */
  const lessOf = (product) => {
    const line = [...cartRef.current].reverse().find((i) => i.id === product.id);
    if (line) updateQty(keyOf(line), -1);
  };
  /** Off altogether, in every size it was put in. */
  const noneOf = (product) => !locked && setCart((prev) => prev.filter((i) => i.id !== product.id));
  const clearCart = () => {
    live.letGo();
    // A deliberate clear ends this private review, including any unit numbers.
    if (checkoutIntentRef.current?.serials) checkoutIntentRef.current = null;
    setCart([]);
  };

  // The cart kept up with the catalogue: when the server sends the items
  // again (after a sale, or a refresh), a line that can no longer be sold
  // comes off and a changed price or stock count is taken in, and the
  // cashier is told, so the charge is never for a stale basket.
  useEffect(() => {
    if (locked || loadingProducts || productsError || cartRef.current.length === 0) return;
    const { cart: next, notes } = reconcileCart(cartRef.current, productsData, { complete: !partial, locationId });
    if (next !== cartRef.current) setCart(next);
    if (notes.length > 0) toast.stop(`The ${say.basket.toLowerCase()} changed`, { description: notes.join('. ') + '.' });
  }, [productsData, partial, locked, loadingProducts, productsError, locationId]);

  // Switching branches starts a fresh sale and releases the previous phone.
  const bizId = bizProfile?.id;
  const tillScope = JSON.stringify([bizId, user?.id, locationId, denied, needsBranch]);
  const lastScope = useRef(tillScope);
  const currentScope = useRef(null);
  useEffect(() => {
    currentScope.current = tillScope;
    return () => { currentScope.current = null; };
  }, [tillScope]);
  useEffect(() => {
    if (outlet && !locationId) setOutlet('');
    if (!canRing || isAdminView || tillClosed || blocked || productsFailed) {
      live.letGo();
      setShowPayment(false);
    }
    if (lastScope.current === tillScope) return;
    lastScope.current = tillScope;
    live.letGo();
    live.seen();
    checkoutIntentRef.current = null;
    setCart([]); setShowPayment(false); setChoosing(null); setCompletedOrder(null); setTakingBack(null); setSearchQ(''); setActiveCategory('ALL');
  }, [tillScope, canRing, isAdminView, tillClosed, blocked, productsFailed, outlet, locationId, live.letGo, live.seen]);

  /** A customer's code read by a scanner: their phone, not an item. */
  const connectPhone = async (code) => {
    if (!canRing || isAdminView || tillClosed || locked || blocked || productsFailed) return;
    const why = await live.connect(code);
    if (why) toast.stop(why);
  };

  // A barcode may belong to a second branch on an unread page. An incomplete
  // list may still be browsed, but a scan cannot prove a unique match.
  const checkCode = (exact) => {
    if (productsFailed || isAdminView) return 'The items are unavailable. Check your access before scanning.';
    if (exact.length > 1 && exact.some(p => p.locationId)) {
      return 'This code matches more than one branch item. Enter the exact SKU for this till.';
    }
    if (retail && (partial || productsError)) {
      return 'The catalogue is incomplete. Check the SKU and choose the item or reload before scanning.';
    }
    return null;
  };

  // A barcode scanner types the code and presses Enter: the one product whose
  // barcode or SKU it is goes in the cart, and the field is ready for the next.
  // A part of a code never rings anything up. When nothing is added the text
  // is selected, so the next scan replaces it instead of joining on to it.
  const onSearchKey = (e) => {
    if (e.key !== 'Enter' || !needle) return;
    e.preventDefault();
    const field = e.currentTarget;
    const exact = findByCode(productsData, needle);
    if (isCustomerQr(needle) || (exact.length === 0 && isAzamanNumber(needle))) { setSearchQ(''); connectPhone(needle); return; }
    const named = visibleProducts.filter((p) => nameMatches(p, needle));
    const problem = (exact.length || named.length) && checkCode(exact);
    if (problem) { field.select(); setActiveCategory('ALL'); toast.stop(problem); return; }
    const hit = exact.length === 1 ? exact[0] : (exact.length === 0 && named.length === 1 ? named[0] : null);
    if (!hit) {
      field.select();
      if (exact.length > 1) {
        setActiveCategory('ALL');
        toast.stop(`${exact.length} items have the code ${needle}. Tap the right one.`);
      } else if (named.length === 0 && !found.some((p) => nameMatches(p, needle))) {
        toast.stop(notFound(needle) ?? `No item has the code or name ${needle}.`);
      }
      return;
    }
    const why = addToCart(hit);
    if (why) { field.select(); toast.stop(`${hit.name}: ${why}`); return; }
    setSearchQ('');
  };

  // A paired staff phone scans into the till (Settings → Paired phones): the
  // item whose barcode or SKU it is goes in the cart, as with a scanner here.
  // Anything else (a customer's pay code) lands in the find field to read.
  useDeviceScans((scan) => {
    const value = String(scan.value).trim();
    const who = scan.staffName ? `${scan.staffName}'s phone` : 'the paired phone';
    const exact = findByCode(productsData, value);
    if (isCustomerQr(value) || (exact.length === 0 && isAzamanNumber(value))) { connectPhone(value); return; }
    const problem = exact.length && checkCode(exact);
    if (problem) { setSearchQ(value); setActiveCategory('ALL'); toast.stop(problem); return; }
    if (exact.length === 1) {
      if (locked) { toast.stop(`${exact[0].name} was not added: finish the payment first (from ${who}).`); return; }
      const why = addToCart(exact[0]);
      if (why) { toast.stop(`${exact[0].name}: ${why}`); return; }
      // Its size is asked for on the screen; it is not in the cart yet.
      if (choicesOf(exact[0]).length > 0) return;
      toast.go(`${exact[0].name} added from ${who}`);
      return;
    }
    setSearchQ(value);
    if (exact.length > 1) {
      setActiveCategory('ALL');
      toast.stop(`${exact.length} items have the code ${value} (from ${who}). Tap the right one.`);
      return;
    }
    const why = notFound(value);
    if (why) toast.stop(`${why} (from ${who})`);
    else toast.neutral(`No item has the code ${scan.value} (from ${who}).`);
  }, { businessProfileId: bizProfile?.id, enabled: canRing && !isAdminView && !blocked });

  // Older tills do not return rates. Only staff already entitled to view
  // presets may use the legacy fallback, scoped to this business.
  const response = settlementQuery.isSuccess ? settlementQuery.data : null;
  const legacy = response?.success === true && response.available === true && response.currency === 'GHS'
    && !Object.hasOwn(response, 'taxRules') && hasPermission(TAX_READ);
  const { data: taxPresets, isSuccess: presetsReady } = useQuery({
    queryKey: ['tax-presets', bizProfile?.id, 'pos'],
    queryFn: () => bookingOpsApi.taxPresets(),
    enabled: Boolean(legacy),
    staleTime: 60_000,
    retry: false,
  });
  const rules = legacy && presetsReady && Array.isArray(taxPresets?.presets)
    ? taxPresets.presets.filter(p => p.isDefault && (p.type !== 'FLAT' || !p.currency || p.currency === 'GHS'))
    : response?.success && response.available && response.currency === 'GHS' ? response.taxRules : null;
  const subtotal = cart.reduce((s, i) => s + i.price * i.qty, 0);
  const taxEstimate = tillTax(subtotal, rules);
  const taxRow = taxEstimate == null ? taxRowLabel(null) : rules.length === 1 ? taxRowLabel(rules[0]) : 'Tax (estimated)';
  const total = subtotal + (taxEstimate ?? 0);

  // One durable idempotency identity per checkout INTENT (backend contract:
  // POST /pos/order dedupes on key + payload fingerprint and replays the
  // original order). The key is bound to the cart fingerprint: it survives
  // retries, changes only when the cart changes, and is cleared on success.
  const checkoutIntentRef = useRef(null);
  const units = shop ? serialPlan(cart, productsData, terms?.serialSaleReady) : { lines: [] };
  // Keep the private input out of the cart, live basket, offline queue,
  // receipt and query mutation cache. It exists for this request only.
  const pendingUnits = useRef(null);

  const placeOrderMutation = useMutation({
    // This mutation itself writes the offline queue. Pausing it until the
    // network returns would leave the sale only in memory on a closed till.
    networkMode: 'always',
    retry: false,
    // `sold` is the cart as it was when the payment was confirmed: what is
    // sent, queued and printed is that, never a cart that moved meanwhile.
    mutationFn: async ({ method, cashGiven, azmAmount, sold: cart, estimate, scope }) => {
      const sets = pendingUnits.current;
      if (scope !== currentScope.current || !sets || units.problem || sets.length !== units.lines.length
          || (sets.length && !online)) {
        throw Object.assign(new Error('Reconnect and review the current sale.'), { statusCode: 409 });
      }
      const { total } = estimate;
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
      // The branch is part of the server fingerprint. A phone going away
      // after a lost sale reply must not mint a second charge or move a sale.
      const { liveBasketId, locationId: phoneBranch } = live.forSale();
      if (blocked || productsFailed || tillClosed || !canRing || (outlet && phoneBranch && phoneBranch !== outlet)) {
        throw Object.assign(new Error('Check the branch before charging.'), { statusCode: 409 });
      }
      const saleBranch = locationId || phoneBranch;
      const serials = serialIntent(sets);
      const sameUnits = (checkoutIntentRef.current?.serials ?? null) === serials;
      const reusableKey = sameUnits && resolveIntentKey(checkoutIntentRef.current, checkout);
      if (checkoutIntentRef.current?.uncertain && (!sameUnits || !reusableKey)) {
        throw Object.assign(new Error('Check Orders first. Retry with the same items, cash and serial numbers, or clear the cart to start a new sale.'), { statusCode: 409 });
      }
      if (!reusableKey) {
        checkoutIntentRef.current = { key: crypto.randomUUID(), fingerprint: checkoutIntentFingerprint(checkout), locationId: saleBranch, serials };
      } else if (saleBranch && saleBranch !== checkoutIntentRef.current.locationId) {
        throw Object.assign(new Error('The branch changed. Check Orders before retrying at the original branch.'), { statusCode: 409 });
      }
      const payload = {
        items: saleItems(cart),
        paymentMethod: method,
        cashGiven: method !== 'AZM' ? cashGiven : undefined,
        azmAmount: method !== 'CASH' ? azmAmount : undefined,
        idempotencyKey: checkoutIntentRef.current.key, source: 'POS',
        // Whoever is watching when the server records it keeps the receipt. It is no part of the sale itself.
        liveBasketId, locationId: checkoutIntentRef.current.locationId,
      };
      if (sets.length) {
        for (const { index, serialNumbers } of sets) payload.items[index].serialNumbers = serialNumbers;
        try {
          return await recordSale(payload);
        } catch (error) {
          if (isUnknownOutcome(error) && checkoutIntentRef.current?.key === payload.idempotencyKey) {
            checkoutIntentRef.current.uncertain = true;
          }
          throw error;
        }
      }
      if (!online) {
        outbox.enqueue({ type: 'CREATE_ORDER', payload }, {
          items: cart.map((i) => ({ name: i.choices ? `${i.name} (${i.choices})` : i.name, qty: i.qty, price: i.price })), total, currency: 'GHS',
        });
        if (!outbox.queued().some(entry => entry.payload?.idempotencyKey === payload.idempotencyKey)) {
          throw Object.assign(new Error('This device could not keep the sale. Reconnect before charging.'), { statusCode: 507 });
        }
        refreshOutbox();
        return { offline: true };
      }
      return recordSale(payload);
    },
    onSettled: () => { pendingUnits.current = null; },
    onSuccess: (data, vars) => {
      if (vars.scope !== currentScope.current) return;
      // The intent is settled (order created or safely enqueued offline with
      // its key). The next checkout mints a fresh identity.
      checkoutIntentRef.current = null;
      const watcher = live.basket?.status === 'LIVE' && !data?.duplicate ? live.basket.customer?.name : null;
      live.sold();
      const amounts = receiptAmounts(data?.offline ? null : data, { ...vars.estimate, cashGiven: vars.cashGiven });
      setCompletedOrder({
        id: data?.offline ? null : data?.order?.id ?? null,
        serialUnitCount: data?.serialUnitCount,
        at: data?.order?.completedAt ?? Date.now(), reference: data?.order?.orderRef, items: vars.sold, lines: data?.offline ? null : data?.lines, amounts,
        paymentMethod: vars.method, cashGiven: vars.cashGiven, offline: data?.offline || false,
        receipt: data?.receipt ? { ...data.receipt, name: watcher } : null,
      });
      setCart([]); setShowPayment(false); setCartOpen(false);
      qc.invalidateQueries({ queryKey: ['orders'] });
      // Stock moved with the sale. A replayed one may already be in the counts held here: those are asked for again.
      if (!data?.offline) refreshAfterSale(data?.duplicate ? null : vars.sold);
      if (!data?.offline) toast.go('Sale recorded');
    },
    onError: (err, vars) => {
      if (vars.scope !== currentScope.current) return;
      // A definitive server answer means the order did NOT go through. No
      // HTTP answer (network drop, timeout) means the outcome is UNKNOWN —
      // the order may exist. The intent key is kept so a re-charge of the
      // same cart replays the original order instead of duplicating it.
      if (isUnknownOutcome(err)) {
        toast.stop('Sale not confirmed. This order may have gone through', {
          description: 'Check Orders before charging the customer again. Retrying the same cart reuses the same checkout ID, so the backend blocks a duplicate charge.',
        });
      } else {
        toast.stop('Order failed: ' + err.message);
      }
    },
  });

  useEffect(() => {
    if (!online || outboxCount === 0) { setSyncing(false); return; }
    let active = true;
    const syncOutbox = async () => {
      setSyncing(true);
      // Each replay starts a fresh request with the current credentials.
      // If the till closed between sales, keep the rest in the original
      // cashier's queue, with their keys and outlet IDs unchanged.
      const { synced, kept, voided } = await outbox.sync((payload) => {
        if (!active) throw new Error('Till closed before replay');
        return recordSale(payload);
      });
      if (!active) return;
      refreshOutbox(); setSyncing(false);
      if (synced > 0) { toast.go(`${synced} offline order(s) synced!`); qc.invalidateQueries({ queryKey: ['orders'] }); refreshAfterSale(null); }
      if (voided.length > 0) {
        toast.stop(`${voided.length} queued sale${voided.length === 1 ? ' was' : 's were'} not recorded`, {
          description: 'Azaman refused it three times. Its receipt is void: take the money back or ring it up again.',
        });
      }
      if (kept > 0) toast.stop(`${kept} order(s) are not sent yet — will retry.`);
    };
    syncOutbox();
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online, outboxCount, outbox]);

  const itemCount = cart.reduce((s, i) => s + i.qty, 0);
  const folded = room === 'narrow' && !cartOpen && cart.length > 0;
  const lowAt = (p) => (Number.isInteger(p.lowStockThreshold) ? p.lowStockThreshold : 5);

  const outletPicker = branches.length > 0 && !denied && !isAdminView && (
    <select className="i-input" aria-label="Till outlet" style={{ minHeight: 48 }}
      value={locationId ?? ''}
      disabled={outletLocked}
      onChange={(e) => { if (!outletLocked && !cartRef.current.length) setOutlet(e.target.value); }}>
      <option value="" disabled={terms.branchRequired === true}>{terms.branchRequired ? 'Choose an outlet' : 'Shared items only'}</option>
      {branches.map(b => <option key={b.id} value={b.id}>{b.label}</option>)}
    </select>
  );
  const choosingOutlet = blocked && !awaitingScope && !isAdminView;
  let items;
  if (loadingProducts || awaitingScope) {
    items = <div className="pos-grid">{Array.from({ length: 12 }).map((_, i) => <Skel key={i} h={196} style={{ borderRadius: 'var(--r5)' }} />)}</div>;
  } else if (isAdminView) {
    items = <OwnerOnlyRefusal label="The product catalog (POS can only run for the business owner)" testId="pos-owner-only-products" />;
  } else if (blocked) {
    items = <Empty icon={ShoppingCart} title="No branch confirmed for this till"
      body="Ask the owner to check your till access." />;
  } else if (productsFailed) {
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
            : 'Nothing can be rung up until it loads.'}
        </div>
        {productsError.statusCode !== 403 && (
          <Button size="sm" icon={RotateCcw} busy={fetchingProducts} onClick={() => refetchProducts()} style={{ marginTop: 6 }}>Try again</Button>
        )}
      </div>
    );
  } else if (visibleProducts.length === 0) {
    const elsewhere = needle && activeCategory !== 'ALL' ? found.length : 0;
    items = (
      <Empty icon={ShoppingCart} title={elsewhere ? `Nothing in ${nameOf(activeCategory)}` : 'No items found'}
        body={elsewhere ? null : (needle && notFound(needle)) || (productsData.length ? 'Try another word, code or category.' : say.noItems)}
        action={elsewhere ? <Button size="sm" onClick={() => setActiveCategory('ALL')}>Show {elsewhere} in all items</Button> : null} />
    );
  } else {
    items = (
      <>
      <div className="pos-grid">
        {visibleProducts.slice(0, shown).map(product => {
          const inCart = cart.reduce((n, i) => (i.id === product.id ? n + i.qty : n), 0);
          const price = cediPrice(product);
          const why = tillSellable(product, locationId);
          const left = tracked(product);
          return (
            <ItemTile key={product.id} product={product} hitTestId="pos-item" inertButton
              category={retail ? (product.sku ? `SKU ${product.sku}` : labelOf(product)) : labelOf(product)}
              price={price === null ? '' : fmt(price)} quantity={inCart} why={why} most={mostOf(product)}
              counted={say.counted} locked={locked}
              note={left !== null && left > 0 ? (
                <span className="pos-item__stock i-num" data-low={left <= lowAt(product) ? '' : undefined}>{left} in stock</span>
              ) : null}
              onAdd={() => { const no = addToCart(product); if (no) toast.stop(`${product.name}: ${no}`); }} onLess={() => lessOf(product)} onNone={() => noneOf(product)} />
          );
        })}
      </div>
      {visibleProducts.length > shown && (
        <div style={{ display: 'grid', justifyItems: 'center', gap: 8, padding: '16px 0' }}>
          <span className="i-small">Showing {shown} of {visibleProducts.length}</span>
          <Button onClick={() => setShown((n) => n + SHOWN)}>Show more</Button>
        </div>
      )}
      </>
    );
  }

  // What the cashier should know about the items on the screen: they are not
  // all here yet, they will not all come, or they are from an earlier answer.
  let catalogNote = null;
  if (!blocked && catalog && !productsFailed && (partial || productsError)) {
    const loadingRest = partial && fetchingProducts;
    catalogNote = (
      <div data-testid="pos-catalog-note" className={`i-banner${loadingRest ? '' : ' i-banner--hold'}`}>
        <div className="i-banner__body">
          {loadingRest
            ? `Loading the rest of the items: ${productsData.length} so far. These can be sold now.`
            : partial
              ? `Only ${productsData.length} items could be loaded; there are more. These can be sold.`
              : `Prices and stock could not be checked again. These are from ${when(catalogAt)}.`}
        </div>
        {!loadingRest && <Button size="sm" icon={RotateCcw} busy={fetchingProducts} onClick={() => refetchProducts()} style={{ flex: 'none' }}>Try again</Button>}
      </div>
    );
  }
  // A count of part of a catalogue is not its count.
  const railCategories = loadingProducts || productsFailed ? [] : partial ? categories.map(([key, , name]) => [key, null, name]) : categories;
  const railTotal = loadingProducts || productsFailed || partial || isAdminView ? null : productsData.length;

  return (
    // The till fills its sheet beside the desk's lists: the items scroll beside
    // the cart. On a phone the page scrolls and the cart is held at the bottom.
    <div ref={frame} className="pos" data-size={room} data-testid="till" data-parts="off">
      <h1 className="sr-only">Point of sale</h1>
      <div className="pos-tillbar">
        {!blocked && <div className="pos-menu__find pos-tillbar__find">
          <Input icon={retail ? ScanBarcode : Search} value={searchQ} onChange={e => setSearchQ(e.target.value)} onKeyDown={onSearchKey}
            placeholder={retail && room === 'narrow' ? 'Scan or search by name or SKU' : say.find} aria-label="Search items"
            style={{ height: 'var(--h-lg)', paddingRight: searchQ ? 44 : undefined }} />
          {searchQ && (
            <Button variant="ghost" size="sm" iconOnly icon={X} aria-label="Clear the search" onClick={() => setSearchQ('')}
              style={{ position: 'absolute', right: 6, top: '50%', translate: '0 -50%' }} />
          )}
        </div>}
        <span className="pos-tillbar__state">
          <Tag tone={online ? 'go' : 'hold'}>{online ? (syncing ? 'Syncing…' : 'Online') : 'Offline'}</Tag>
          {outboxCount > 0 && <Tag tone="hold">{outboxCount} queued</Tag>}
        </span>
      </div>

      {tillClosed && (
        <div data-testid="pos-till-closed" role="status" className="i-banner i-banner--hold">
          <Lock size={18} strokeWidth={1.75} />
          <div className="i-banner__body">
            <span className="i-banner__title">This till cannot record a sale yet.</span>{' '}
            Azaman is not taking till sales at the moment, so nothing is charged here. Do not take money for a sale rung up on this screen until it says otherwise.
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
                  {sale.receipt?.total != null ? ` · ${moneyText(sale.receipt.total, sale.receipt.currency || 'GHS')} (the till's estimate)` : ''}
                  {sale.lastReason && <div className="i-small">Azaman said: {sale.lastReason}</div>}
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

      {choosingOutlet ? (
        <section className="i-card" aria-label="Till access" style={{ padding: 20, width: '100%', maxWidth: 480, marginInline: 'auto', display: 'grid', gap: 12, alignSelf: 'start', boxSizing: 'border-box' }}>
          {outletPicker ? <>
            <h2 className="i-h3">Choose the branch for this sale</h2>
            {outletPicker}
            <p className="i-small" style={{ margin: 0 }}>You’ll see shared items and stock at this branch.</p>
          </> : items}
        </section>
      ) : <div className="pos-body">
        <section aria-label="Items" className="pos-menu">
          <div className="pos-menu__bar"><CategoryRail categories={railCategories} total={railTotal} value={activeCategory} onChange={setActiveCategory} /></div>
          <div className="pos-menu__main">
            {catalogNote}
            <div className="pos-menu__scroll">{items}</div>
          </div>
        </section>

        {/* The cart: a ticket that fills the height beside the items, or is held at the bottom on a phone. */}
        <aside aria-label={say.basket} className="i-card pos-ticket" data-held={room === 'narrow' && cart.length > 0 ? '' : undefined}>
          <header className="pos-ticket__head">
            <div className="pos-ticket__title" style={{ alignItems: 'center' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <ShoppingCart size={18} strokeWidth={1.75} style={{ color: 'var(--text-2)' }} />
                <h2 className="i-h3">{say.basket}</h2>
                {cart.length > 0 && <span className="i-count" aria-label={`${itemCount} ${itemCount === 1 ? 'item' : 'items'}`}>{itemCount}</span>}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                {cart.length > 0 && room === 'narrow' && (
                  <Button variant="ghost" size="sm" icon={folded ? ChevronUp : ChevronDown} aria-expanded={!folded} onClick={() => setCartOpen((v) => !v)}>
                    {folded ? 'Show' : 'Fold'}
                  </Button>
                )}
                {cart.length > 0 && (
                  <Button variant="ghost" size="sm" icon={Trash2} onClick={clearCart} disabled={locked}>{say.clear}</Button>
                )}
              </div>
            </div>
            {outletPicker}
            {canRing && !blocked && !productsFailed && !isAdminView && !tillClosed && !completedOrder && (online || live.basket) && <CustomerPhone key={tillScope} live={live} outletId={locationId} />}
          </header>

          <div className="pos-ticket__scroll" hidden={folded}>
            {cart.length === 0 ? (
              room === 'narrow'
                ? <p className="i-small" style={{ margin: 0 }}>Nothing {say.counted} yet. {say.emptyBody}</p>
                : <div style={{ margin: 'auto 0' }}><Empty icon={ShoppingCart} title={`Nothing ${say.counted} yet`} body={say.emptyBody} /></div>
            ) : (
              <div className="pos-ticket__cards">
                {cart.map(item => (
                  <TicketLine key={keyOf(item)} name={item.name} choices={item.choices} photo={item.photo ?? null} locked={locked}
                    quantity={item.qty} most={item.most ?? MOST} each={`${fmt(item.price)} each`} amount={fmt(item.price * item.qty)}
                    onQuantity={(quantity) => updateQty(keyOf(item), quantity - item.qty)} />
                ))}
              </div>
            )}
          </div>

          {cart.length > 0 && (
            <footer className="pos-ticket__foot">
              <div className="pos-ticket__row"><span className="i-text">Subtotal</span><span className="pos-ticket__fig i-num">{fmt(subtotal)}</span></div>
              <div className="pos-ticket__row"><span className="i-text">{taxRow}</span><span className="pos-ticket__fig i-num">{taxEstimate == null ? '\u2014' : fmt(taxEstimate)}</span></div>
              <div className="pos-ticket__due">
                <span className="i-h3">Total</span>
                <span className="pos-ticket__due-fig i-num" aria-live="polite" data-testid="pos-total">{fmt(total)}</span>
              </div>
              <Button variant="primary" size="lg" icon={Banknote} onClick={() => { live.cancelConnect(); setShowPayment(true); }} disabled={!canRing || tillClosed || blocked || productsFailed} style={{ width: '100%' }}>
                Charge {fmt(total)}
              </Button>
              {!canRing && <p className="i-small" style={{ margin: 0 }}>Taking payment needs the right to manage orders.</p>}
              {!online && (
                <p className="i-small" style={{ margin: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, color: 'var(--hold)' }}>
                  <WifiOff size={14} strokeWidth={1.75} />
                  {units.lines.length || units.problem ? 'Reconnect before charging for these items.' : 'Order will be queued offline'}
                </p>
              )}
            </footer>
          )}
        </aside>
      </div>}

      {choosing && (
        <ChooseOptions product={choosing} base={toPesewas(cediPrice(choosing))} into={say.basket.toLowerCase()}
          onClose={() => setChoosing(null)}
          onDone={(selection) => {
            const why = addToCart(choosing, selection);
            setChoosing(null);
            if (why) toast.stop(`${choosing.name}: ${why}`);
          }} />
      )}
      {showPayment && !blocked && !tillClosed && !productsFailed && (
        <PaymentModal key={JSON.stringify([tillScope, units])}
          units={units} online={online} total={total} taxUnknown={taxEstimate == null}
          onClose={() => { if (!placeOrderMutation.isPending) setShowPayment(false); }}
          onConfirm={({ sets = [], ...payData }) => {
            if (pendingUnits.current) return;
            pendingUnits.current = sets;
            placeOrderMutation.mutate({
              ...payData, scope: tillScope, sold: cart, estimate: { subtotal, tax: taxEstimate, total },
            });
          }} isLoading={placeOrderMutation.isPending} />
      )}
      {completedOrder && (
        <ReceiptModal
          order={completedOrder} bizName={bizProfile?.businessName} onClose={() => setCompletedOrder(null)}
          onTakeBack={completedOrder.id && hasPermission('orders.refund')
            ? () => { setTakingBack({ id: completedOrder.id, orderRef: completedOrder.reference, serialUnitCount: completedOrder.serialUnitCount }); setCompletedOrder(null); } : undefined}
        />
      )}
      {takingBack && !blocked && !isAdminView && hasPermission('orders.refund') && (
        <UndoSaleDialog
          sale={takingBack} businessId={bizProfile?.id} onClose={() => setTakingBack(null)}
          onDone={() => { qc.invalidateQueries({ queryKey: ['orders'] }); refreshAfterSale(null); }}
        />
      )}
    </div>
  );
}

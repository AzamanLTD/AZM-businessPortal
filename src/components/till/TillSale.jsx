/**
 * The sale: what has been picked, what it comes to, the cash on the number
 * pad, and the button that records it.
 *
 * What is due is an estimate here: the lines at their cedi prices plus the
 * business's tax when this person may read it. The server works out the
 * real total when the sale is recorded, and refuses short cash.
 */
import { Banknote, Delete, Minus, Plus, Trash2 } from 'lucide-react';

import { Button } from '@/components/instrument';
import { changeDue, minorToString, money } from '@/lib/counterModel';
import { cartCount, cashToSend, padPress } from '@/lib/tillModel';

const row = { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, fontSize: 13 };
const eyebrow = { fontSize: 11, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--text-3)', fontWeight: 600 };
const key = {
  height: 46, borderRadius: 'var(--r3)', border: '1px solid var(--line)', background: 'var(--surface)',
  color: 'var(--text)', fontSize: 17, fontWeight: 600, cursor: 'pointer', display: 'grid', placeItems: 'center',
};

/**
 * @param {object} props
 * @param {Array} props.cart                    [{ id, name, pricePesewas, qty, sku }]
 * @param {bigint} props.subtotal
 * @param {bigint|null} props.tax               null when not known to this person
 * @param {string} props.taxName
 * @param {string} props.cash                   the pad's text
 * @param {{ ok: boolean, why: string|null }} props.open   whether the till can take a sale, and why not
 * @param {{ title: string, detail: string }|null} props.problem
 */
export default function TillSale({ cart, subtotal, tax, taxName, cash, onCash, onQuantity, onClear, onPay, busy, open, problem, roomById }) {
  const due = tax == null ? subtotal : subtotal + tax;
  const given = changeDue(cash, due);
  const exact = cashToSend(cash) != null;
  const empty = cart.length === 0;
  const canPay = open.ok && !empty && exact && given.ok && !busy;
  const press = (k) => onCash(padPress(cash, k));

  return (
    <aside aria-label="Sale" data-testid="till-sale"
      style={{ borderRadius: 'var(--r5)', background: 'var(--surface)', border: '1px solid var(--line)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      <header style={{ padding: '14px 16px', borderBottom: '1px solid var(--line)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h2 style={{ fontSize: 15, fontWeight: 700, margin: 0, color: 'var(--text)' }}>
          Sale{!empty && <span className="i-num" style={{ fontWeight: 500, color: 'var(--text-3)', marginLeft: 8, fontSize: 13 }}>{cartCount(cart)} item{cartCount(cart) === 1 ? '' : 's'}</span>}
        </h2>
        {!empty && (
          <button type="button" onClick={onClear} aria-label="Clear the sale"
            style={{ background: 'none', border: 0, cursor: 'pointer', color: 'var(--text-3)', display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12 }}>
            <Trash2 size={13} /> Clear
          </button>
        )}
      </header>

      <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10, maxHeight: 260, overflowY: 'auto' }}>
        {empty ? (
          <div data-testid="till-sale-empty" style={{ fontSize: 13, color: 'var(--text-3)', padding: '8px 0' }}>Tap a product, or scan its barcode, to start a sale.</div>
        ) : cart.map((line) => (
          <div key={line.id} data-testid={`till-line-${line.id}`} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{line.name}</div>
              <div className="i-num" style={{ fontSize: 11.5, color: 'var(--text-3)' }}>{money(BigInt(line.pricePesewas), 'GHS')} each</div>
            </div>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flex: 'none' }}>
              <button type="button" aria-label={`One fewer ${line.name}`} onClick={() => onQuantity(line.id, line.qty - 1)}
                style={{ ...key, width: 28, height: 28, borderRadius: 999, fontSize: 12 }}><Minus size={13} /></button>
              <span className="i-num" style={{ minWidth: 18, textAlign: 'center', fontWeight: 650, fontSize: 14 }}>{line.qty}</span>
              <button type="button" aria-label={`One more ${line.name}`} onClick={() => onQuantity(line.id, line.qty + 1)} disabled={(roomById[line.id] ?? 0) <= 0}
                style={{ ...key, width: 28, height: 28, borderRadius: 999, fontSize: 12, opacity: (roomById[line.id] ?? 0) <= 0 ? 0.4 : 1 }}><Plus size={13} /></button>
            </span>
            <span className="i-num" style={{ flex: 'none', minWidth: 84, textAlign: 'right', fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>
              {money(BigInt(line.pricePesewas) * BigInt(line.qty), 'GHS')}
            </span>
          </div>
        ))}
      </div>

      <div style={{ margin: '0 16px', padding: 12, borderRadius: 'var(--r4)', background: 'var(--surface-sunk)', display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={row}><span style={{ color: 'var(--text-2)' }}>Subtotal</span><span className="i-num" data-testid="till-subtotal">{money(subtotal, 'GHS')}</span></div>
        <div style={row}>
          <span style={{ color: 'var(--text-2)' }}>{tax == null ? 'Tax' : `Tax${taxName ? ` (${taxName})` : ''}, estimated`}</span>
          <span className="i-num" data-testid="till-tax">{tax == null ? 'added by the till' : money(tax, 'GHS')}</span>
        </div>
        <div style={{ ...row, fontSize: 16, fontWeight: 700, color: 'var(--text)', paddingTop: 6, borderTop: '1px solid var(--line)' }}>
          <span>{tax == null ? 'Total before tax' : 'Total'}</span><span className="i-num" data-testid="till-total">{money(due, 'GHS')}</span>
        </div>
      </div>

      <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10 }}>
          <span style={eyebrow}>Cash received</span>
          <span className="i-num" data-testid="till-cash" aria-live="polite" style={{ fontSize: 22, fontWeight: 650, color: cash ? 'var(--text)' : 'var(--text-3)' }}>
            GH₵ {cash || '0.00'}
          </span>
        </div>
        <div style={{ minHeight: 18, fontSize: 12.5 }}>
          {exact && given.ok && !empty && (
            <span data-testid="till-change" style={{ color: 'var(--text-2)' }}>Change{tax == null ? ' before tax' : ''}: <strong className="i-num" style={{ color: 'var(--text)' }}>{money(given.change, 'GHS')}</strong></span>
          )}
          {exact && !given.ok && !empty && <span data-testid="till-short" style={{ color: 'var(--stop)' }}>That is less than the total.</span>}
        </div>

        <div role="group" aria-label="Number pad" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
          {['7', '8', '9'].map((k) => <button key={k} type="button" style={key} onClick={() => press(k)}>{k}</button>)}
          <button type="button" style={{ ...key, fontSize: 13 }} aria-label="Clear the cash" onClick={() => press('clear')}>C</button>
          {['4', '5', '6'].map((k) => <button key={k} type="button" style={key} onClick={() => press(k)}>{k}</button>)}
          <button type="button" style={key} aria-label="Delete the last digit" onClick={() => press('back')}><Delete size={17} /></button>
          {['1', '2', '3'].map((k) => <button key={k} type="button" style={key} onClick={() => press(k)}>{k}</button>)}
          <button type="button" style={{ ...key, fontSize: 12.5, fontWeight: 650 }} data-testid="till-exact" disabled={empty}
            aria-label="Exact cash" onClick={() => onCash(minorToString(due, 'GHS'))}>Exact</button>
          <button type="button" style={key} onClick={() => press('.')}>.</button>
          <button type="button" style={key} onClick={() => press('0')}>0</button>
          <button type="button" style={key} onClick={() => press('00')}>00</button>
          <span />
        </div>

        {problem && (
          <div role="alert" data-testid="till-problem" style={{ padding: 12, borderRadius: 'var(--r4)', border: '1px solid color-mix(in oklch, var(--stop) 40%, transparent)', background: 'color-mix(in oklch, var(--stop) 6%, transparent)' }}>
            <div style={{ fontSize: 13, fontWeight: 650, color: 'var(--text)' }}>{problem.title}</div>
            <div style={{ fontSize: 12.5, color: 'var(--text-2)', marginTop: 3, lineHeight: 1.45 }}>{problem.detail}</div>
          </div>
        )}

        {open.ok ? (
          <Button variant="primary" size="lg" icon={Banknote} busy={busy} disabled={!canPay} onClick={onPay} data-testid="till-pay" style={{ height: 'var(--h-xl)' }}>
            Record the sale
          </Button>
        ) : (
          <div data-testid="till-closed" role="status" style={{ padding: 12, borderRadius: 'var(--r4)', border: '1px solid var(--line)', background: 'var(--surface-sunk)', fontSize: 12.5, color: 'var(--text-2)', lineHeight: 1.45 }}>
            {open.why}
          </div>
        )}
      </div>
    </aside>
  );
}

/**
 * The menu, as cards with a quantity stepper: tap + to put an item on this
 * round. Prices are in the selected tab's currency, taken from the product
 * as the server sent it. An item that cannot go on this tab (sold out, or no
 * confirmed cedi price on a cedi tab) is shown, greyed, with the reason.
 */
import { useMemo, useState } from 'react';
import { Minus, Plus, Search, UtensilsCrossed, X } from 'lucide-react';

import { Skel, Empty } from '@/components/instrument';
import { money, priceFor, sellable } from '@/lib/counterModel';
import { safeImageUrl } from '@/lib/safeUrl';

const titled = (s) => String(s || 'Other').toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

const stepBtn = (enabled, filled) => ({
  width: 28, height: 28, borderRadius: 999, display: 'grid', placeItems: 'center', flex: 'none',
  border: filled ? '1px solid transparent' : '1px solid var(--line-firm)',
  background: filled ? 'var(--text)' : 'var(--surface)', color: filled ? 'var(--surface)' : 'var(--text)',
  cursor: enabled ? 'pointer' : 'not-allowed', opacity: enabled ? 1 : 0.4,
});

/**
 * @param {object} props
 * @param {Array} props.products
 * @param {'GHS'|'USDC'} props.currency     the currency prices are shown in
 * @param {Record<string, number>} props.quantities   productId → quantity on this round
 * @param {(product: object, quantity: number) => void} props.onQuantity
 * @param {string|null} props.locked        why nothing can be added right now, or null
 */
export default function MenuGrid({ products, loading, failed, refused, refusedWhy = null, currency, quantities, onQuantity, locked }) {
  // How many items there are is known only once the menu has arrived: a
  // refused or failed menu has no count, not 0.
  const counted = !loading && !failed && !refused;
  const [category, setCategory] = useState('ALL');
  const [query, setQuery] = useState('');

  const categories = useMemo(() => {
    const counts = new Map();
    for (const p of products) counts.set(p.category || 'OTHER', (counts.get(p.category || 'OTHER') || 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [products]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return products.filter((p) => (category === 'ALL' || (p.category || 'OTHER') === category)
      && (!q || p.name?.toLowerCase().includes(q)));
  }, [products, category, query]);

  const chip = (active) => ({
    padding: '7px 13px', borderRadius: 999, fontSize: 12.5, fontWeight: 600, whiteSpace: 'nowrap', cursor: 'pointer',
    border: active ? '1px solid transparent' : '1px solid var(--line)',
    background: active ? 'var(--text)' : 'var(--surface)', color: active ? 'var(--surface)' : 'var(--text-2)',
    display: 'inline-flex', alignItems: 'center', gap: 6,
  });

  return (
    <section aria-label="Menu" data-testid="counter-menu" style={{ minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
        <h2 style={{ fontSize: 15, fontWeight: 650, color: 'var(--text)', margin: 0, flex: 'none' }}>Menu</h2>
        <div style={{ display: 'flex', gap: 6, overflowX: 'auto', flex: '1 1 200px', minWidth: 0, paddingBottom: 2 }}>
          <button type="button" style={chip(category === 'ALL')} aria-pressed={category === 'ALL'} onClick={() => setCategory('ALL')}>
            All {counted && <span className="i-num" style={{ opacity: 0.7 }}>{products.length}</span>}
          </button>
          {categories.map(([key, count]) => (
            <button key={key} type="button" style={chip(category === key)} aria-pressed={category === key} onClick={() => setCategory(key)}>
              {titled(key)} <span className="i-num" style={{ opacity: 0.7 }}>{count}</span>
            </button>
          ))}
        </div>
        <label style={{ position: 'relative', flex: '0 1 220px', minWidth: 150 }}>
          <Search size={14} style={{ position: 'absolute', left: 11, top: '50%', translate: '0 -50%', color: 'var(--text-3)' }} />
          <input className="i-input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find an item"
            aria-label="Find an item" style={{ paddingLeft: 32, paddingRight: query ? 30 : undefined, height: 'var(--h-lg)', borderRadius: 999 }} />
          {query && (
            <button type="button" aria-label="Clear search" onClick={() => setQuery('')}
              style={{ position: 'absolute', right: 8, top: '50%', translate: '0 -50%', background: 'none', border: 0, cursor: 'pointer', color: 'var(--text-3)', display: 'grid' }}>
              <X size={14} />
            </button>
          )}
        </label>
      </div>

      {locked && !loading && !failed && !refused && (
        <div data-testid="menu-locked" style={{ fontSize: 12.5, color: 'var(--text-3)', marginBottom: 10 }}>{locked}</div>
      )}

      {loading ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(250px, 100%), 1fr))', gap: 12 }}>
          {Array.from({ length: 6 }).map((_, i) => <Skel key={i} h={96} />)}
        </div>
      ) : refused ? (
        <div data-testid="menu-refused" role="status" style={{ padding: 16, borderRadius: 'var(--r4)', border: '1px solid var(--line)', background: 'var(--surface)', fontSize: 13, color: 'var(--text-2)' }}>
          {refusedWhy || (
            <><strong style={{ color: 'var(--text)' }}>You have not been given the menu.</strong> Adding items needs the right to see the menu. Ask the owner to add it in Settings, under Team Access.</>
          )}
        </div>
      ) : failed ? (
        <div data-testid="menu-failed" role="status" style={{ padding: 16, borderRadius: 'var(--r4)', border: '1px solid var(--line)', background: 'var(--surface)', fontSize: 13, color: 'var(--text-2)' }}>
          <strong style={{ color: 'var(--text)' }}>The menu could not be loaded.</strong> Refresh to try again.
        </div>
      ) : visible.length === 0 ? (
        <Empty title={products.length ? 'Nothing matches' : 'No items on the menu yet'}
          body={products.length ? 'Try another word or category.' : 'Add items in Products, with a cedi price for cash sales.'} />
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(250px, 100%), 1fr))', gap: 12 }}>
          {visible.map((product) => {
            const quantity = quantities[product.id] || 0;
            const can = sellable(product, currency);
            const enabled = can.ok && !locked;
            const photo = Array.isArray(product.imageUrls) ? product.imageUrls[0] : null;
            return (
              <article key={product.id} data-testid={`menu-item-${product.id}`}
                style={{
                  display: 'flex', gap: 12, padding: 10, borderRadius: 'var(--r4)', background: 'var(--surface)',
                  border: quantity > 0 ? '1.5px solid var(--text)' : '1px solid var(--line)', opacity: can.ok ? 1 : 0.62, minWidth: 0,
                }}>
                <div style={{ width: 64, height: 64, borderRadius: 'var(--r3)', overflow: 'hidden', flex: 'none', background: 'var(--surface-sunk)', display: 'grid', placeItems: 'center' }}>
                  {safeImageUrl(photo)
                    ? <img src={safeImageUrl(photo)} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    : <UtensilsCrossed size={22} strokeWidth={1.5} color="var(--text-3)" />}
                </div>
                {/* The name has the full width; the price sits on the bottom row beside the stepper. */}
                <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 6 }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 11, color: 'var(--text-3)' }}>{titled(product.category)}</div>
                    <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--text)', lineHeight: 1.25, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{product.name}</div>
                  </div>
                  {can.ok ? (
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 6, flexWrap: 'wrap' }}>
                      <span className="i-num" style={{ fontSize: 13.5, fontWeight: 650, color: 'var(--text)', marginRight: 'auto', whiteSpace: 'nowrap' }}>
                        {money(priceFor(product, currency), currency)}
                      </span>
                      {quantity > 0 && (
                        <>
                          <button type="button" aria-label={`One fewer ${product.name}`} style={stepBtn(enabled, false)} disabled={!enabled}
                            onClick={() => onQuantity(product, quantity - 1)}><Minus size={14} /></button>
                          <span className="i-num" aria-label={`${quantity} on this round`} style={{ minWidth: 18, textAlign: 'center', fontSize: 14, fontWeight: 650, color: 'var(--text)' }}>{quantity}</span>
                        </>
                      )}
                      <button type="button" aria-label={`Add ${product.name}`} style={stepBtn(enabled && quantity < 50, true)} disabled={!enabled || quantity >= 50}
                        onClick={() => onQuantity(product, quantity + 1)}><Plus size={14} /></button>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
                      <span className="i-num" style={{ fontSize: 13.5, fontWeight: 650, color: 'var(--text-3)' }}>
                        {product.isAvailable === false && priceFor(product, currency) != null ? money(priceFor(product, currency), currency) : ''}
                      </span>
                      <span data-testid={`menu-item-${product.id}-why`} style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-3)' }}>{can.why}</span>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

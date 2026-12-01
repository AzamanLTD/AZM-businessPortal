/**
 * The menu, as cards with a quantity stepper: tap + to put an item on this
 * round. Prices are in the selected tab's currency, taken from the product
 * as the server sent it. An item that cannot go on this tab (sold out, or no
 * confirmed cedi price on a cedi tab) is shown, greyed, with the reason.
 */
import { useMemo, useState } from 'react';
import { Ban, Minus, Plus, Search, UtensilsCrossed, X } from 'lucide-react';

import { Button, Skel, Empty, Failed } from '@/components/instrument';
import { money, priceFor, sellable } from '@/lib/counterModel';
import { safeImageUrl } from '@/lib/safeUrl';

/** A category as the server names it ('FOOD_BEVERAGE') in words. */
const titled = (s) => {
  const words = String(s || 'Other').toLowerCase().replace(/_/g, ' ');
  if (words === 'food beverage') return 'Food and beverage';
  return words.replace(/^\w/, (c) => c.toUpperCase());
};

/** A stepper button: as tall as a finger, a hairline circle. */
const step = { width: 'var(--h-lg)', height: 'var(--h-lg)', padding: 0 };

/** A filter chip: a pill, the chosen one on the business's soft tint. */
const chip = (active) => ({
  display: 'inline-flex', alignItems: 'center', gap: 6, flex: 'none', height: 'var(--h-lg)', padding: '0 16px',
  borderRadius: 'var(--rp)', cursor: 'pointer', whiteSpace: 'nowrap', font: '500 14px/1 var(--font)',
  border: `1px solid ${active ? 'var(--accent-edge)' : 'var(--line-firm)'}`,
  background: active ? 'var(--accent-soft)' : 'var(--surface)', color: active ? 'var(--accent-ink)' : 'var(--text-2)',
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

  const grid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(250px, 100%), 1fr))', gap: 12 };
  const countIn = (active) => ({ color: active ? 'var(--accent-ink)' : 'var(--text-3)' });

  return (
    <section aria-label="Menu" data-testid="counter-menu" style={{ minWidth: 0, display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <h2 className="i-h2" style={{ flex: 'none' }}>Menu</h2>
        <div style={{ display: 'flex', gap: 8, overflowX: 'auto', flex: '1 1 200px', minWidth: 0, paddingBottom: 2 }}>
          <button type="button" style={chip(category === 'ALL')} aria-pressed={category === 'ALL'} onClick={() => setCategory('ALL')}>
            All {counted && <span className="i-num" style={countIn(category === 'ALL')}>{products.length}</span>}
          </button>
          {categories.map(([key, count]) => (
            <button key={key} type="button" style={chip(category === key)} aria-pressed={category === key} onClick={() => setCategory(key)}>
              {titled(key)} <span className="i-num" style={countIn(category === key)}>{count}</span>
            </button>
          ))}
        </div>
        <label style={{ position: 'relative', flex: '0 1 240px', minWidth: 160 }}>
          <Search size={16} strokeWidth={1.75} style={{ position: 'absolute', left: 12, top: '50%', translate: '0 -50%', color: 'var(--text-3)', pointerEvents: 'none' }} />
          <input className="i-input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find an item"
            aria-label="Find an item" style={{ paddingLeft: 36, paddingRight: query ? 44 : undefined, height: 'var(--h-lg)' }} />
          {query && (
            <Button variant="ghost" size="sm" iconOnly icon={X} aria-label="Clear search" onClick={() => setQuery('')}
              style={{ position: 'absolute', right: 6, top: '50%', translate: '0 -50%' }} />
          )}
        </label>
      </div>

      {locked && !loading && !failed && !refused && (
        <div data-testid="menu-locked" className="i-small">{locked}</div>
      )}

      {loading ? (
        <div style={grid}>
          {Array.from({ length: 6 }).map((_, i) => <Skel key={i} h={112} style={{ borderRadius: 'var(--r4)' }} />)}
        </div>
      ) : refused ? (
        <div data-testid="menu-refused" role="status" className="i-banner">
          <Ban size={18} strokeWidth={1.75} style={{ color: 'var(--text-3)' }} />
          <div className="i-banner__body">
            {refusedWhy || (
              <><strong className="i-strong">You have not been given the menu.</strong> Adding items needs the right to see the menu. Ask the owner to add it in Settings, under Team Access.</>
            )}
          </div>
        </div>
      ) : failed ? (
        <Failed inline testId="menu-failed" title={<><strong className="i-strong">The menu could not be loaded.</strong> Refresh to try again.</>} />
      ) : visible.length === 0 ? (
        <div className="i-card">
          <Empty icon={UtensilsCrossed} title={products.length ? 'Nothing matches' : 'No items on the menu yet'}
            body={products.length ? 'Try another word or category.' : 'Add items in Products, with a cedi price for cash sales.'} />
        </div>
      ) : (
        <div style={grid}>
          {visible.map((product) => {
            const quantity = quantities[product.id] || 0;
            const can = sellable(product, currency);
            const enabled = can.ok && !locked;
            const photo = Array.isArray(product.imageUrls) ? product.imageUrls[0] : null;
            return (
              <article key={product.id} data-testid={`menu-item-${product.id}`}
                style={{
                  display: 'flex', gap: 12, padding: 12, borderRadius: 'var(--r4)', background: 'var(--surface)', minWidth: 0,
                  border: `1px solid ${quantity > 0 ? 'var(--accent-ink)' : 'var(--line)'}`,
                  outline: quantity > 0 ? '1px solid var(--accent-ink)' : 'none', outlineOffset: -2,
                  opacity: can.ok ? 1 : 0.62,
                }}>
                <div style={{ width: 64, height: 64, borderRadius: 'var(--r2)', overflow: 'hidden', flex: 'none', background: 'var(--surface-sunk)', display: 'grid', placeItems: 'center' }}>
                  {safeImageUrl(photo)
                    ? <img src={safeImageUrl(photo)} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    : <UtensilsCrossed size={20} strokeWidth={1.75} color="var(--text-3)" />}
                </div>
                {/* The name has the full width; the price sits on the bottom row beside the stepper. */}
                <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 8 }}>
                  <div style={{ minWidth: 0 }}>
                    <div className="i-small">{titled(product.category)}</div>
                    <div style={{ font: '500 14px/1.35 var(--font)', color: 'var(--text)', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{product.name}</div>
                  </div>
                  {can.ok ? (
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 4, flexWrap: 'wrap' }}>
                      <span className="i-num" style={{ fontSize: 15, fontWeight: 600, color: 'var(--text)', marginRight: 'auto', whiteSpace: 'nowrap' }}>
                        {money(priceFor(product, currency), currency)}
                      </span>
                      {quantity > 0 && (
                        <>
                          <Button iconOnly icon={Minus} aria-label={`One fewer ${product.name}`} style={step} disabled={!enabled}
                            onClick={() => onQuantity(product, quantity - 1)} />
                          <span className="i-num" aria-label={`${quantity} on this round`} style={{ minWidth: 24, textAlign: 'center', fontSize: 15, fontWeight: 600, color: 'var(--text)' }}>{quantity}</span>
                        </>
                      )}
                      <Button iconOnly icon={Plus} aria-label={`Add ${product.name}`} style={step} disabled={!enabled || quantity >= 50}
                        onClick={() => onQuantity(product, quantity + 1)} />
                    </div>
                  ) : (
                    <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
                      <span className="i-num" style={{ fontSize: 15, fontWeight: 600, color: 'var(--text-3)' }}>
                        {product.isAvailable === false && priceFor(product, currency) != null ? money(priceFor(product, currency), currency) : ''}
                      </span>
                      <span data-testid={`menu-item-${product.id}-why`} style={{ font: '500 13px/1.3 var(--font)', color: 'var(--text-3)' }}>{can.why}</span>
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

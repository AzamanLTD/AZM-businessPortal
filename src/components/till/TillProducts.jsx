/**
 * The till's shelf: category tiles with how many items each holds, then the
 * items. Tapping an item puts one on the sale. An item that cannot be sold
 * here (no confirmed cedi price, sold out, out of stock) is shown greyed
 * with the reason.
 */
import { useMemo } from 'react';
import { Package } from 'lucide-react';

import { Skel, Empty } from '@/components/instrument';
import { money } from '@/lib/counterModel';
import { roomFor, tillSellable } from '@/lib/tillModel';

const titled = (s) => String(s || 'Other').toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

export default function TillProducts({ products, loading, failed, category, onCategory, query, quantities, onAdd, locked }) {
  const categories = useMemo(() => {
    const counts = new Map();
    for (const p of products) counts.set(p.category || 'OTHER', (counts.get(p.category || 'OTHER') || 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [products]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return products.filter((p) => (category === 'ALL' || (p.category || 'OTHER') === category)
      && (!q || p.name?.toLowerCase().includes(q) || String(p.sku || '').toLowerCase().includes(q) || String(p.barcode || '').toLowerCase() === q));
  }, [products, category, query]);

  const tile = (key, label, count) => {
    const active = category === key;
    return (
      <button key={key} type="button" aria-pressed={active} data-testid={`till-category-${key}`} onClick={() => onCategory(key)}
        style={{
          flex: '0 0 auto', minWidth: 112, textAlign: 'left', padding: '10px 14px', borderRadius: 'var(--r4)', cursor: 'pointer',
          border: active ? '1px solid transparent' : '1px solid var(--line)',
          background: active ? 'var(--text)' : 'var(--surface)', color: active ? 'var(--surface)' : 'var(--text)',
        }}>
        <div style={{ fontSize: 12, opacity: 0.72 }}>{label}</div>
        <div className="i-num" style={{ fontSize: 18, fontWeight: 650, marginTop: 4 }}>{count}</div>
      </button>
    );
  };

  return (
    <section aria-label="Products" data-testid="till-products" style={{ minWidth: 0 }}>
      <div style={{ display: 'flex', gap: 10, overflowX: 'auto', paddingBottom: 4, marginBottom: 14 }}>
        {tile('ALL', 'All', products.length)}
        {categories.map(([key, count]) => tile(key, titled(key), count))}
      </div>

      <h2 style={{ fontSize: 15, fontWeight: 650, color: 'var(--text)', margin: '0 0 10px' }}>Choose products</h2>

      {loading ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(150px, 100%), 1fr))', gap: 12 }}>
          {Array.from({ length: 8 }).map((_, i) => <Skel key={i} h={196} />)}
        </div>
      ) : failed ? (
        <div data-testid="till-products-failed" role="status" style={{ padding: 16, borderRadius: 'var(--r4)', border: '1px solid var(--line)', background: 'var(--surface)', fontSize: 13, color: 'var(--text-2)' }}>
          <strong style={{ color: 'var(--text)' }}>The products could not be loaded.</strong> Refresh to try again.
        </div>
      ) : visible.length === 0 ? (
        <Empty title={products.length ? 'Nothing matches' : 'No products yet'}
          body={products.length ? 'Try another word, code or category.' : 'Add products, each with a cedi price, to sell them here.'} />
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(150px, 100%), 1fr))', gap: 12 }}>
          {visible.map((product) => {
            const inCart = quantities[product.id] || 0;
            const can = tillSellable(product);
            const room = roomFor(product, inCart);
            const enabled = can.ok && room > 0 && !locked;
            return (
              <button key={product.id} type="button" data-testid={`till-product-${product.id}`} disabled={!enabled}
                aria-label={can.ok ? `Add ${product.name}` : `${product.name}: ${can.why}`}
                onClick={() => onAdd(product)}
                className="i-home-tile"
                style={{
                  textAlign: 'left', padding: 8, borderRadius: 'var(--r4)', cursor: enabled ? 'pointer' : 'not-allowed',
                  border: inCart > 0 ? '1.5px solid var(--text)' : undefined, opacity: can.ok ? 1 : 0.58,
                  display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0, position: 'relative',
                }}>
                <div style={{ aspectRatio: '4 / 3', borderRadius: 'var(--r3)', overflow: 'hidden', background: 'var(--surface-sunk)', display: 'grid', placeItems: 'center' }}>
                  {product.imageUrl
                    ? <img src={product.imageUrl} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    : <Package size={26} strokeWidth={1.4} color="var(--text-3)" />}
                </div>
                {inCart > 0 && (
                  <span className="i-num" aria-hidden="true"
                    style={{ position: 'absolute', top: 14, right: 14, minWidth: 24, height: 24, padding: '0 6px', borderRadius: 999, display: 'grid', placeItems: 'center', background: 'var(--text)', color: 'var(--surface)', fontSize: 12, fontWeight: 700 }}>
                    {inCart}
                  </span>
                )}
                <div style={{ minWidth: 0, padding: '0 2px 2px' }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)', lineHeight: 1.25, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', minHeight: '2.5em' }}>{product.name}</div>
                  <div style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 4, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {product.sku ? `Code ${product.sku}` : ' '}
                    {product.stockQuantity != null && <>{product.sku ? ' · ' : ''}{product.stockQuantity} in stock</>}
                  </div>
                  <div className="i-num" style={{ fontSize: 13.5, fontWeight: 650, color: can.ok ? 'var(--text)' : 'var(--text-3)', marginTop: 6 }}
                    data-testid={`till-product-${product.id}-price`}>
                    {can.ok ? money(BigInt(product.pricePesewas), 'GHS') : can.why}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}

import { useRef } from 'react';
import { ChevronLeft, ChevronRight, Package } from '@/components/icons';
import { Card, CardBody, CardHead, Tag } from '@/components/instrument';
import { fmtCedi } from '@/lib/commerceMoney';
import { asList, guestMenu } from '@/lib/productsModel';
import { safeImageUrl } from '@/lib/safeUrl';

function Rail({ section, items }) {
  const row = useRef(null);
  const name = section?.name || 'More';
  function step(direction) {
    const el = row.current;
    if (el?.firstElementChild) el.scrollBy({ left: direction * (el.firstElementChild.offsetWidth + 12), behavior: 'instant' });
  }
  return (
    <section aria-label={name}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <h3 style={{ margin: 0, overflowWrap: 'anywhere' }}>{name}</h3>
        {section?.isFeatured && <Tag tone="go">Featured</Tag>}
        <div style={{ flex: 1 }} />
        {items.length > 1 && [-1, 1].map((direction) => (
          <button key={direction} type="button" aria-label={(direction < 0 ? 'Previous in ' : 'Next in ') + name}
            style={{ background: 'var(--surface-sunk)', color: 'var(--text)', borderRadius: '50%', border: 0, height: 48, width: 48, cursor: 'pointer' }}
            onClick={() => step(direction)}>
            {direction < 0 ? <ChevronLeft size={18} /> : <ChevronRight size={18} />}
          </button>
        ))}
      </div>
      <ul ref={row} style={{ display: 'flex', listStyle: 'none', overflowX: 'auto', gap: 12, scrollSnapType: 'x mandatory', margin: 0, padding: '12px 0' }}>
        {items.map(({ product: p, soldOut }) => {
          const photo = safeImageUrl(p.cutoutUrl) || safeImageUrl(p.media?.cutoutUrl) || asList(p.imageUrls).map(safeImageUrl).find(Boolean);
          return (
            <li key={p.id} style={{ flex: '0 0 min(164px,75%)', scrollSnapAlign: 'start', overflowWrap: 'anywhere' }}>
              <div style={{ display: 'grid', placeItems: 'center', height: 160, background: 'var(--surface-sunk)', borderRadius: 'var(--r3)', borderBottom: '5px solid var(--line)', marginBottom: 10, opacity: soldOut ? .55 : 1 }}>
                {photo ? <img loading="lazy" src={photo} alt="" style={{ width: '100%', height: 145, objectFit: 'contain' }} />
                  : <div className="i-small"><Package size={22} /> No photo</div>}
              </div>
              <strong>{p.name}</strong>
              <div className="i-num">{Number(p.priceGhs) > 0 ? fmtCedi(p.priceGhs) : '\u2014'}</div>
              {soldOut && <Tag tone="stop">Sold out</Tag>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export default function ShopShelfPreview({ sections, products, ids, branchName }) {
  // Keep branch filtering from Products. These are digital collections, not the outlet floor map.
  const groups = guestMenu(sections, products.filter((p) => p.isAvailable !== false), ids)
    .map(({ section, items }) => ({
      section,
      items: items.filter(({ product, soldOut }) => !soldOut || product.outOfStockDisplay !== 'HIDE')
        .sort((a, b) => Number(a.soldOut) - Number(b.soldOut)
          || (b.product.totalOrders ?? 0) - (a.product.totalOrders ?? 0)
          || String(a.product.name).localeCompare(String(b.product.name))),
    }))
    .filter((group) => group.items.length)
    .sort((a, b) => Number(Boolean(b.section?.isFeatured)) - Number(Boolean(a.section?.isFeatured)));
  return (
    <Card data-testid="guest-preview">
      <CardHead><span>Shop shelves</span>{branchName && <Tag>{branchName}</Tag>}</CardHead>
      <CardBody>
        <p className="i-small">Preview of the loaded catalogue. Feature a section to put it first.</p>
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr)', gap: 16 }}>
          {groups.map((g) => <Rail key={g.section?.id ?? 'more'} {...g} />)}
          {!groups.length && <p>No products are visible on these shelves yet.</p>}
        </div>
      </CardBody>
    </Card>
  );
}

/**
 * How guests see the menu: the sections in their order, each with the items
 * that are on the menu. A sold-out item stays in its place, greyed, as the
 * guest sees it; an item taken off the menu is not shown. It is drawn from the
 * products and sections the page already loaded, in cedis only, and a price
 * the server has not confirmed is a dash.
 *
 * This is a preview of what the page holds, not a second copy of the guest
 * app: the guest app draws its own screen from the same server answers.
 */
import { Card, CardBody, CardHead, Tag } from '@/components/instrument';
import { Package } from '@/components/icons';
import { fmtCedi } from '@/lib/commerceMoney';
import { asList, guestMenu } from '@/lib/productsModel';
import { safeImageUrl } from '@/lib/safeUrl';

const clamp = (lines) => ({ display: '-webkit-box', WebkitLineClamp: lines, WebkitBoxOrient: 'vertical', overflow: 'hidden' });

function Line({ product, soldOut }) {
  const photo = asList(product.imageUrls).find((u) => typeof u === 'string');
  const groups = asList(product.modifierGroups).map((g) => g?.name).filter(Boolean);
  const sizes = asList(product.variants).length;
  return (
    <li data-testid={`guest-item-${product.id}`} data-sold-out={soldOut || undefined} style={{ listStyle: 'none', display: 'flex', gap: 12, padding: '12px 0', borderTop: '1px solid var(--line)', opacity: soldOut ? 0.55 : 1 }}>
      <div style={{ flex: 1, minWidth: 0, display: 'grid', gap: 4, alignContent: 'start' }}>
        <div style={{ font: '600 15px/1.3 var(--font)', color: 'var(--text)', overflowWrap: 'anywhere' }}>{product.name || 'Unnamed item'}</div>
        {product.description && <div className="i-small" style={clamp(2)}>{product.description}</div>}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span className="i-num" style={{ font: '600 14px/1.3 var(--font)', color: 'var(--text)' }}>
            {product.priceGhs != null ? fmtCedi(product.priceGhs) : '—'}
          </span>
          {soldOut && <Tag tone="stop">Sold out</Tag>}
        </div>
        {(sizes > 0 || groups.length > 0) && (
          <div className="i-small">{[sizes > 0 && 'Choose a size', groups.length > 0 && `Add-ons: ${groups.join(', ')}`].filter(Boolean).join(' · ')}</div>
        )}
      </div>
      <div style={{ width: 72, height: 72, flex: 'none', borderRadius: 'var(--r3)', overflow: 'hidden', background: 'var(--surface-sunk)', display: 'grid', placeItems: 'center' }}>
        {safeImageUrl(photo)
          ? <img src={safeImageUrl(photo)} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
          : <Package size={20} strokeWidth={1.75} color="var(--text-2)" aria-hidden />}
      </div>
    </li>
  );
}

export default function MenuGuestPreview({ sections, products, ids, branchName }) {
  const groups = guestMenu(sections, products, ids);
  return (
    <Card data-testid="guest-preview">
      <CardHead>
        <span>How guests see your menu</span>
        {branchName && <Tag>{branchName}</Tag>}
      </CardHead>
      <CardBody>
        {groups.length === 0 ? (
          <div className="i-small" data-testid="guest-preview-empty">Nothing is on the menu yet. Add a product and it shows here the way a guest sees it.</div>
        ) : (
          <div style={{ display: 'grid', gap: 20, maxWidth: 520, margin: '0 auto' }}>
            {groups.map(({ section, items }) => (
              <section key={section?.id || 'loose'} aria-label={section?.name || 'Other items'} data-testid={`guest-section-${section?.id || 'loose'}`}>
                <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, paddingBottom: 6 }}>
                  <h3 className="i-h3" style={{ margin: 0 }}>{section?.name || 'Other items'}</h3>
                  {section?.availableFrom && section?.availableTo && <span className="i-small">{section.availableFrom} to {section.availableTo}</span>}
                </div>
                <ul style={{ margin: 0, padding: 0 }}>
                  {items.map(({ product, soldOut }) => <Line key={product.id} product={product} soldOut={soldOut} />)}
                </ul>
              </section>
            ))}
          </div>
        )}
      </CardBody>
    </Card>
  );
}

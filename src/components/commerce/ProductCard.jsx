/**
 * One product on the Products page: its picture, name, what it is and where
 * it sits, its price in USDC with the confirmed cedi price beside it (never
 * converted), whether it is sold out, and what the person may do with it.
 */
import { Copy, Package, Pencil, PowerOff } from 'lucide-react';

import { Button, Card, CardBody, Switch, Tag } from '@/components/instrument';
import { fmtCedi, fmtDollar } from '@/lib/commerceMoney';
import { asList, categoryLabel, tagLabel } from '@/lib/productsModel';
import { safeImageUrl } from '@/lib/safeUrl';

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export default function ProductCard({
  product, sectionName, soldOut, canEdit, canMark, marking, onEdit, onDuplicate, onDeactivate, onMark,
}) {
  const inactive = product.isActive === false;
  const photo = asList(product.imageUrls).find((u) => typeof u === 'string');
  const tags = asList(product.tags);
  const variants = asList(product.variants).length;
  const groups = asList(product.modifierGroups).length;
  const facts = [
    product.preparationMins != null && `${product.preparationMins} min to prepare`,
    variants > 0 && plural(variants, 'size or type', 'sizes or types'),
    groups > 0 && plural(groups, 'add-on group', 'add-on groups'),
  ].filter(Boolean);

  return (
    <Card data-testid={`product-${product.id}`} style={{ display: 'flex', flexDirection: 'column', minWidth: 0, opacity: inactive ? 0.72 : 1 }}>
      <CardBody style={{ display: 'flex', gap: 12, flex: 1, minWidth: 0 }}>
        <div style={{ width: 64, height: 64, flex: 'none', borderRadius: 'var(--r3)', overflow: 'hidden', background: 'var(--surface-sunk)', display: 'grid', placeItems: 'center', border: '1px solid var(--line)' }}>
          {safeImageUrl(photo)
            ? <img src={safeImageUrl(photo)} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            : <Package size={22} strokeWidth={1.5} color="var(--text-3)" />}
        </div>
        <div style={{ flex: 1, minWidth: 0, display: 'grid', gap: 4, alignContent: 'start' }}>
          {(product.category || sectionName) && (
            <div style={{ fontSize: 11.5, color: 'var(--text-3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {[categoryLabel(product.category), sectionName].filter(Boolean).join(' · ')}
            </div>
          )}
          <div style={{ font: '620 13.5px/1.3 var(--font)', color: 'var(--text)', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
            {product.name || 'Unnamed item'}
          </div>
          {product.description && (
            <div style={{ fontSize: 12, color: 'var(--text-3)', lineHeight: 1.45, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
              {product.description}
            </div>
          )}
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap', marginTop: 2 }}>
            <span className="i-num" data-testid={`product-${product.id}-usdc`} style={{ font: '650 14px/1.2 var(--mono)', color: 'var(--text)' }}>
              {fmtDollar(product.priceUsdc)}
            </span>
            {product.priceGhs === null && <span style={{ fontSize: 11.5, color: 'var(--text-3)' }}>No cedi price</span>}
            {product.priceGhs != null && (
              <span className="i-num" data-testid={`product-${product.id}-ghs`} style={{ font: '560 12.5px/1.2 var(--mono)', color: 'var(--text-2)' }}>
                {fmtCedi(product.priceGhs)}
              </span>
            )}
          </div>
          {tags.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
              {tags.map((t) => (
                <span key={t} style={{ padding: '1px 7px', borderRadius: 999, border: '1px solid var(--line)', background: 'var(--surface-sunk)', fontSize: 11, color: 'var(--text-2)' }}>
                  {tagLabel(t)}
                </span>
              ))}
            </div>
          )}
          {facts.length > 0 && <div style={{ fontSize: 11.5, color: 'var(--text-3)' }}>{facts.join(' · ')}</div>}
        </div>
      </CardBody>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '8px 14px', borderTop: '1px solid var(--line)', flexWrap: 'wrap' }}>
        {inactive ? (
          <Tag tone="neutral">Off the menu</Tag>
        ) : canMark ? (
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, cursor: marking ? 'progress' : 'pointer' }}>
            <Switch checked={!soldOut} disabled={marking} onChange={(onSale) => onMark(product, !onSale)} />
            <span style={{ fontSize: 12, fontWeight: 600, color: soldOut ? 'var(--stop)' : 'var(--text-2)' }}>{soldOut ? 'Sold out' : 'On sale'}</span>
          </label>
        ) : (
          <Tag tone={soldOut ? 'stop' : 'go'}>{soldOut ? 'Sold out' : 'On sale'}</Tag>
        )}
        {canEdit && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <Button size="xs" variant="ghost" iconOnly icon={Copy} aria-label={`Copy ${product.name}`} title="Make a copy" onClick={() => onDuplicate(product)} />
            {!inactive && (
              <Button size="xs" variant="ghost" iconOnly icon={PowerOff} aria-label={`Take ${product.name} off the menu`} title="Take off the menu" onClick={() => onDeactivate(product)} />
            )}
            <Button size="xs" variant="outline" icon={Pencil} aria-label={`Edit ${product.name}`} onClick={() => onEdit(product)}>Edit</Button>
          </div>
        )}
      </div>
    </Card>
  );
}

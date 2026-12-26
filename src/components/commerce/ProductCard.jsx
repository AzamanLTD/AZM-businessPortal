/**
 * One product on the Products page: its picture, name, what it is and where
 * it sits, its confirmed cedi price (a dash when it has none), whether it is sold out, and what the person may do with it.
 */
import { Copy, Megaphone, Package, Pencil, PowerOff } from '@/components/icons';

import { Button, Card, CardBody, Switch, Tag } from '@/components/instrument';
import { fmtCedi } from '@/lib/commerceMoney';
import { asList, categoryLabel, hiddenByAzaman, tagLabel } from '@/lib/productsModel';
import { safeImageUrl } from '@/lib/safeUrl';

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const clamp = (lines) => ({ display: '-webkit-box', WebkitLineClamp: lines, WebkitBoxOrient: 'vertical', overflow: 'hidden' });
const CHIP = {
  display: 'inline-flex', alignItems: 'center', height: 24, padding: '0 10px', borderRadius: 'var(--rp)',
  background: 'var(--surface-sunk)', color: 'var(--text-2)', font: '500 13px/1 var(--font)',
};

export default function ProductCard({
  product, sectionName, soldOut, canEdit, canMark, marking, onEdit, onDuplicate, onDeactivate, onMark, onSell,
}) {
  const heldByAzaman = hiddenByAzaman(product);
  const inactive = heldByAzaman || product.isActive === false;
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
    <Card data-testid={`product-${product.id}`} style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
      <CardBody style={{ display: 'flex', gap: 14, flex: 1, minWidth: 0 }}>
        <div style={{ width: 64, height: 64, flex: 'none', borderRadius: 'var(--r2)', overflow: 'hidden', background: 'var(--surface-sunk)', display: 'grid', placeItems: 'center' }}>
          {safeImageUrl(photo)
            ? <img src={safeImageUrl(photo)} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            : <Package size={20} strokeWidth={1.75} color="var(--text-2)" />}
        </div>
        <div style={{ flex: 1, minWidth: 0, display: 'grid', gap: 6, alignContent: 'start' }}>
          <div style={{ display: 'grid', gap: 2 }}>
            {(product.category || sectionName) && (
              <div className="i-small" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {[categoryLabel(product.category), sectionName].filter(Boolean).join(' · ')}
              </div>
            )}
            <div className="i-h3" style={clamp(2)}>
              {product.name || 'Unnamed item'}
            </div>
          </div>
          {product.description && (
            <div className="i-small" style={clamp(2)}>
              {product.description}
            </div>
          )}
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
            {product.priceGhs != null ? (
              <span className="i-num" data-testid={`product-${product.id}-ghs`} style={{ font: '600 14px/1.3 var(--font)', color: 'var(--text)' }}>
                {fmtCedi(product.priceGhs)}
              </span>
            ) : (
              <>
                <span className="i-num" data-testid={`product-${product.id}-no-price`} style={{ font: '600 14px/1.3 var(--font)', color: 'var(--text)' }}>—</span>
                <span className="i-small">No cedi price set</span>
              </>
            )}
          </div>
          {tags.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {tags.map((t) => <span key={t} style={CHIP}>{tagLabel(t)}</span>)}
            </div>
          )}
          {facts.length > 0 && <div className="i-small">{facts.join(' · ')}</div>}
        </div>
      </CardBody>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '10px 14px 10px 20px', borderTop: '1px solid var(--line)', flexWrap: 'wrap', minHeight: 52 }}>
        {inactive ? (
          <Tag tone={heldByAzaman ? 'stop' : 'neutral'}>{heldByAzaman ? 'Hidden by Azaman' : 'Off the menu'}</Tag>
        ) : canMark ? (
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 10, cursor: marking ? 'progress' : 'pointer' }}>
            <Switch checked={!soldOut} disabled={marking} onChange={(onSale) => onMark(product, !onSale)} label={`${product.name}: on sale`} />
            <span style={{ font: '500 13px/1.3 var(--font)', color: soldOut ? 'var(--stop)' : 'var(--text-2)' }}>{soldOut ? 'Sold out' : 'On sale'}</span>
          </label>
        ) : (
          <Tag tone={soldOut ? 'stop' : 'go'}>{soldOut ? 'Sold out' : 'On sale'}</Tag>
        )}
        {onSell && !inactive && (
          <Button size="sm" variant="ghost" iconOnly icon={Megaphone} aria-label={`Sell ${product.name} from a story`} title="Sell from a story" onClick={() => onSell(product)} />
        )}
        {canEdit && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
            {!heldByAzaman && (
              <Button size="sm" variant="ghost" iconOnly icon={Copy} aria-label={`Copy ${product.name}`} title="Make a copy" onClick={() => onDuplicate(product)} />
            )}
            {!inactive && (
              <Button size="sm" variant="ghost" iconOnly icon={PowerOff} aria-label={`Take ${product.name} off the menu`} title="Take off the menu" onClick={() => onDeactivate(product)} />
            )}
            <Button size="sm" icon={Pencil} aria-label={`Edit ${product.name}`} onClick={() => onEdit(product)} style={{ marginLeft: 4 }}>Edit</Button>
          </div>
        )}
      </div>
    </Card>
  );
}

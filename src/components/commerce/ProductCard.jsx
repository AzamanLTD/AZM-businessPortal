/**
 * One product on the Products page, led by its picture: large enough to know
 * the dish at a glance. Under it the name and its confirmed cedi price (a dash
 * when it has none). What is out of the ordinary is written on the picture.
 * The picture opens the product; the circle on its corner selects it. The same
 * card stands upright or lies wide (`dish-grid[data-view]`, dish.css).
 */
import { Check, Copy, Image as Picture, LayoutGrid, List, Megaphone, MoreHorizontal, Pencil, Plus, PowerOff } from '@/components/icons';

import { Switch, Tag } from '@/components/instrument';
import { Pop } from '@/components/rows/Pop';
import { fmtCedi } from '@/lib/commerceMoney';
import { asList, categoryLabel, hiddenByAzaman, tagLabel } from '@/lib/productsModel';
import { safeImageUrl } from '@/lib/safeUrl';
import '@/styles/dish.css';

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export default function ProductCard({
  product, sectionName, soldOut, canEdit, canMark, marking, selected = false, onSelect, onEdit, onDuplicate, onDeactivate, onMark, onSell,
}) {
  const heldByAzaman = hiddenByAzaman(product);
  const inactive = heldByAzaman || product.isActive === false;
  const name = product.name || 'Unnamed item';
  const photo = safeImageUrl(asList(product.imageUrls).find((u) => typeof u === 'string'));
  const variants = asList(product.variants).length;
  const groups = asList(product.modifierGroups).length;
  const facts = [
    ...asList(product.tags).map(tagLabel),
    product.preparationMins != null && `${product.preparationMins} min to prepare`,
    variants > 0 && plural(variants, 'size or type', 'sizes or types'),
    groups > 0 && plural(groups, 'add-on group', 'add-on groups'),
  ].filter(Boolean);
  const more = canEdit ? [
    { label: 'Edit', icon: Pencil, act: onEdit },
    !inactive && onSell && { label: 'Sell from a story', icon: Megaphone, act: onSell },
    !heldByAzaman && { label: 'Make a copy', icon: Copy, act: onDuplicate },
    !inactive && { label: 'Take off the menu', icon: PowerOff, act: onDeactivate, danger: true },
  ].filter(Boolean) : [];
  const image = photo
    ? <img src={photo} alt="" loading="lazy" />
    : <span className="dish-none"><Picture size={30} strokeWidth={1.5} aria-hidden />No picture yet</span>;

  return (
    <article className="dish" data-testid={`product-${product.id}`} data-pick={(onSelect && !inactive) || undefined} data-selected={selected || undefined} data-quiet={inactive || soldOut || undefined}>
      <div className="dish-picture">
        {canEdit ? <button type="button" className="dish-open" aria-label={`Edit ${name}`} onClick={() => onEdit(product)}>{image}</button> : image}
        <div className="dish-says">
          {heldByAzaman ? <Tag tone="stop">Hidden by Azaman</Tag>
            : inactive ? <Tag tone="neutral">Off the menu</Tag>
              : soldOut ? <Tag tone="stop">Sold out</Tag> : <span className="sr-only">On sale</span>}
        </div>
      </div>
      <div className="dish-words">
        {(product.category || sectionName) && <div className="i-small dish-line">{sectionName || categoryLabel(product.category)}</div>}
        <div className="dish-name">{name}</div>
        {facts.length > 0 && <div className="i-small dish-line" title={facts.join(' · ')}>{facts.join(' · ')}</div>}
      </div>
      <div className="dish-foot">
        <div style={{ minWidth: 0 }}>
          {product.priceGhs != null
            ? <span className="dish-price i-num" data-testid={`product-${product.id}-ghs`}>{fmtCedi(product.priceGhs)}</span>
            : <><span className="dish-price i-num" data-testid={`product-${product.id}-no-price`}>—</span> <span className="i-small">No cedi price set</span></>}
        </div>
        <div className="dish-acts">
          {!inactive && canMark && <Switch checked={!soldOut} disabled={marking} onChange={(onSale) => onMark(product, !onSale)} label={`${product.name}: on sale`} />}
          {more.length > 1 && !heldByAzaman && (
            <Pop
              kind="menu" name={`More for ${name}`} title={name} align="end"
              button={(props) => <button type="button" className="rw-dots__button" aria-label={`More for ${name}`} {...props}><MoreHorizontal size={20} strokeWidth={2} aria-hidden /></button>}
            >
              {(close) => more.map((item) => (
                <button key={item.label} type="button" role="menuitem" tabIndex={-1} className="rw-item" data-danger={item.danger || undefined} onClick={() => { close(); item.act(product); }}>
                  <item.icon size={17} strokeWidth={1.75} aria-hidden /><span className="rw-item__words">{item.label}</span>
                </button>
              ))}
            </Pop>
          )}
        </div>
      </div>
      {onSelect && !inactive && (
        <label className="dish-pick">
          <input type="checkbox" checked={selected} onChange={() => onSelect(product)} aria-label={`Select ${name}`} />
          <span aria-hidden>{selected ? <Check size={18} strokeWidth={2.5} /> : <Plus size={18} strokeWidth={2} />}</span>
        </label>
      )}
    </article>
  );
}

/** What can be done with the selected ones, at the foot of the page. */
export function SelectedBar({ count, busy, onSoldOut, onSale, onHide, onClear }) {
  if (!count) return null;
  return (
    <div className="dish-bar" role="region" aria-label="Selected products" data-testid="selected-bar">
      <strong>{count} selected</strong>
      {onSoldOut && <button type="button" className="i-btn" disabled={busy} onClick={onSoldOut}>Sold out</button>}
      {onSale && <button type="button" className="i-btn" disabled={busy} onClick={onSale}>Back on sale</button>}
      {onHide && <button type="button" className="i-btn" disabled={busy} onClick={onHide}>Hide</button>}
      <button type="button" className="i-btn i-btn--ghost" disabled={busy} onClick={onClear}>Clear</button>
    </div>
  );
}

const VIEW_KEY = 'az.products.view';
/** How this device shows the products: 'tall' cards or 'wide' ones. */
export function savedView() {
  try { return window.localStorage.getItem(VIEW_KEY) === 'wide' ? 'wide' : 'tall'; } catch { return 'tall'; }
}

/** The two ways to see the products, side by side; the choice stays on this device. */
export function ViewSwitch({ value, onChange }) {
  const choose = (view) => {
    try { window.localStorage.setItem(VIEW_KEY, view); } catch { /* kept for this visit only */ }
    onChange(view);
  };
  return (
    <div className="dish-view" role="group" aria-label="How to show the products">
      <button type="button" aria-label="Tall cards" aria-pressed={value === 'tall'} onClick={() => choose('tall')}><LayoutGrid size={18} strokeWidth={1.75} aria-hidden /></button>
      <button type="button" aria-label="Wide cards" aria-pressed={value === 'wide'} onClick={() => choose('wide')}><List size={18} strokeWidth={1.75} aria-hidden /></button>
    </div>
  );
}

/**
 * One item on a till's grid: a wide card, its picture on the left and beside
 * it the kind, the price, the name and a counter. The whole card is the button
 * that adds one (a big target for a thumb). Once there is one, the counter's
 * minus takes one away and the round button in the corner, which was a plus,
 * is a cross that takes the item off altogether. An item that cannot be sold
 * here is shown, dimmed, with the reason in words and no button to press.
 *
 * The picture is the product's Photo Studio cut-out when it has one (it sits
 * whole on its plate), else its first photo, else its initials.
 */
import { Minus, Plus, X } from '@/components/icons';

import { safeImageUrl } from '@/lib/safeUrl';

/**
 * The picture to show for a product, as the server sends it: `media.cutoutUrl`
 * (Photo Studio) or the first of `imageUrls`. Null when it has neither.
 */
export function productPhoto(product) {
  const cutout = safeImageUrl(product?.media && typeof product.media === 'object' ? product.media.cutoutUrl : null);
  if (cutout) return { src: cutout, cutout: true };
  const first = Array.isArray(product?.imageUrls) ? safeImageUrl(product.imageUrls[0]) : null;
  return first ? { src: first, cutout: false } : null;
}

/** 'Jollof rice with chicken' → 'JR': for an item with no picture. */
export function initials(name) {
  const words = String(name || '').replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '·';
  return (words[0][0] + (words[1]?.[0] || '')).toUpperCase();
}

/**
 * @param {object} props
 * @param {object} props.product
 * @param {string} [props.category]       the category in words, above the name
 * @param {import('react').ReactNode} props.price   the price, as it is to be shown
 * @param {number} props.quantity         how many are on the round or cart
 * @param {string|null} props.why         why it cannot be sold here, or null
 * @param {boolean} [props.locked]        nothing can be added right now (the reason is said elsewhere)
 * @param {number} [props.most]           the most of one item a round may hold
 * @param {import('react').ReactNode} [props.note]  a line under the price (stock left)
 * @param {() => void} props.onAdd
 * @param {() => void} props.onLess
 * @param {() => void} [props.onNone]     takes every one of it off; without it the corner stays a plus
 * @param {string} [props.counted]      what the count means ("on this round")
 * @param {string} [props.testId]
 * @param {string} [props.hitTestId]      a test id for the add button itself
 * @param {boolean} [props.inertButton]   an item that cannot be sold is still a button, disabled
 *                                        (the till's grid is one list of buttons); else it is no button
 */
export default function ItemTile({ product, category, price, quantity, why, locked = false, most = 50, note = null, counted = 'on this round', onAdd, onLess, onNone, testId, hitTestId, inertButton = false }) {
  const photo = productPhoto(product);
  const sellable = !why;
  const canAdd = sellable && !locked && quantity < most;
  const chosen = quantity > 0;
  const body = (
    <>
      <span className="pos-item__photo">
        {photo
          ? <img src={photo.src} alt="" loading="lazy" data-cutout={photo.cutout ? '' : undefined} />
          : <span className="pos-item__mono" aria-hidden>{initials(product.name)}</span>}
      </span>
      <span className="pos-item__text">
        <span className="pos-item__top">
          <span className="pos-item__cat">{category}</span>
          <span className="pos-item__price i-num">{price}</span>
        </span>
        <span className="pos-item__name">{product.name}</span>
        {note}
        {!sellable && <span className="pos-item__why" data-testid={testId ? `${testId}-why` : undefined}>{why}</span>}
      </span>
    </>
  );
  return (
    <article className="pos-item" data-testid={testId} data-on={chosen ? '' : undefined} data-off={sellable ? undefined : ''}>
      {sellable ? (
        <button type="button" className="pos-item__hit" aria-label={`Add ${product.name}`} disabled={!canAdd}
          data-testid={hitTestId} onClick={onAdd}>
          {body}
        </button>
      ) : inertButton ? (
        <button type="button" className="pos-item__hit" disabled aria-label={`${product.name}: ${why}`} data-testid={hitTestId}>
          {body}
        </button>
      ) : (
        <div className="pos-item__hit">{body}</div>
      )}
      {(sellable || chosen) && (
        // The counter lies over the card: only its minus is a button of its
        // own, a tap on the rest goes through to the card and adds one.
        <span className="pos-item__count">
          {chosen ? (
            <button type="button" className="pos-item__round" aria-label={`One fewer ${product.name}`} disabled={locked} onClick={onLess}>
              <Minus size={14} strokeWidth={2.25} />
            </button>
          ) : <span className="pos-item__round" aria-hidden><Minus size={14} strokeWidth={2.25} /></span>}
          <span className="pos-item__qty i-num" aria-hidden={chosen ? undefined : true} aria-label={chosen ? `${quantity} ${counted}` : undefined}>{quantity}</span>
          <span className="pos-item__round" aria-hidden data-spent={canAdd ? undefined : ''}><Plus size={14} strokeWidth={2.25} /></span>
        </span>
      )}
      {(sellable || chosen) && (
        <span className="pos-notch">
          {chosen && onNone ? (
            <button type="button" className="pos-notch__button" data-on aria-label={`Take ${product.name} off`} disabled={locked} onClick={onNone}>
              <X size={16} strokeWidth={2} />
            </button>
          ) : <span className="pos-notch__button" aria-hidden><Plus size={16} strokeWidth={2} /></span>}
        </span>
      )}
    </article>
  );
}

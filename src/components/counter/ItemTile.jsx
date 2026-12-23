/**
 * One item on a till's grid. The whole card is the button that adds one (a
 * big target for a thumb); once there is one, a small button on the photo
 * takes one away. An item that cannot be sold here is shown, dimmed, with the
 * reason in words and no button to press.
 *
 * The picture is the product's Photo Studio cut-out when it has one (it sits
 * whole on its plate), else its first photo, else its initials.
 */
import { Minus, Plus } from '@/components/icons';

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
 * @param {string} [props.counted]      what the count on the photo means ("on this round")
 * @param {string} [props.testId]
 * @param {string} [props.hitTestId]      a test id for the add button itself
 * @param {boolean} [props.inertButton]   an item that cannot be sold is still a button, disabled
 *                                        (the till's grid is one list of buttons); else it is no button
 */
export default function ItemTile({ product, category, price, quantity, why, locked = false, most = 50, note = null, counted = 'on this round', onAdd, onLess, testId, hitTestId, inertButton = false }) {
  const photo = productPhoto(product);
  const sellable = !why;
  const canAdd = sellable && !locked && quantity < most;
  const body = (
    <>
      <span className="pos-item__photo">
        {photo
          ? <img src={photo.src} alt="" loading="lazy" data-cutout={photo.cutout ? '' : undefined} />
          : <span className="pos-item__mono" aria-hidden>{initials(product.name)}</span>}
      </span>
      <span className="pos-item__text">
        {category && <span className="pos-item__cat">{category}</span>}
        <span className="pos-item__name">{product.name}</span>
        {note}
      </span>
      <span className="pos-item__foot">
        {sellable ? (
          <>
            <span className="pos-item__price i-num">{price}</span>
            <span className="pos-item__plus" aria-hidden><Plus size={16} strokeWidth={2} /></span>
          </>
        ) : (
          <>
            <span className="pos-item__price i-num">{price}</span>
            <span className="pos-item__why" data-testid={testId ? `${testId}-why` : undefined}>{why}</span>
          </>
        )}
      </span>
    </>
  );
  return (
    <article className="pos-item" data-testid={testId} data-on={quantity > 0 ? '' : undefined} data-off={sellable ? undefined : ''}>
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
      {quantity > 0 && (
        <>
          <span className="pos-item__qty i-num" aria-label={`${quantity} ${counted}`}>{quantity}</span>
          <button type="button" className="pos-item__less" aria-label={`One fewer ${product.name}`} disabled={locked} onClick={onLess}>
            <Minus size={16} strokeWidth={2} />
          </button>
        </>
      )}
    </article>
  );
}

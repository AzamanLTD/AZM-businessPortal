/**
 * One line of an order being put together: a small white card with the name,
 * a counter, what it comes to, and a round cross in its corner that takes it
 * off. The same card serves the restaurant's round and the shop's basket.
 */
import { Minus, Plus, X } from '@/components/icons';
import { initials } from './ItemTile';

/**
 * @param {object} props
 * @param {string} props.name
 * @param {string} [props.choices]    its size and extras, in words
 * @param {{src: string, cutout: boolean}|null} [props.photo]   null: its initials; left out: no picture at all
 * @param {number} props.quantity
 * @param {number} [props.most]
 * @param {import('react').ReactNode} props.amount   what the line comes to
 * @param {import('react').ReactNode} [props.each]   the price of one
 * @param {boolean} [props.locked]
 * @param {(quantity: number) => void} props.onQuantity
 * @param {string} [props.testId]
 */
export default function TicketLine({ name, choices, photo, quantity, most = 50, amount, each, locked = false, onQuantity, testId }) {
  const full = `${name}${choices ? `, ${choices}` : ''}`;
  return (
    <div className="pos-card" data-testid={testId}>
      {photo !== undefined && (
        <span className="pos-card__photo">
          {photo ? <img src={photo.src} alt="" data-cutout={photo.cutout ? '' : undefined} />
            : <span className="pos-item__mono" aria-hidden>{initials(name)}</span>}
        </span>
      )}
      <span className="pos-card__words">
        <span className="pos-card__name">{name}</span>
        {choices && <span className="i-small">{choices}</span>}
        {each && <span className="i-small i-num">{each}</span>}
      </span>
      <span className="pos-card__foot">
        <span className="pos-card__count">
          <button type="button" className="pos-item__round" aria-label={`One fewer ${full}`} disabled={locked} onClick={() => onQuantity(quantity - 1)}><Minus size={14} strokeWidth={2.25} /></button>
          <span className="pos-item__qty i-num">{quantity}</span>
          <button type="button" className="pos-item__round" aria-label={`One more ${full}`} disabled={locked || quantity >= most} onClick={() => onQuantity(quantity + 1)}><Plus size={14} strokeWidth={2.25} /></button>
        </span>
        <span className="pos-card__amount i-num">{amount}</span>
      </span>
      <span className="pos-notch" data-at="top">
        <button type="button" className="pos-notch__button" aria-label={`Take ${full} off`} disabled={locked} onClick={() => onQuantity(0)}><X size={14} strokeWidth={2} /></button>
      </span>
    </div>
  );
}

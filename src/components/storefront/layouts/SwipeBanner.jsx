// Up to six catalogue items on one banner, as the app's component_store.dart
// draws them: the store's name, the item in front with its price, and the
// photos beside it, either overlapping or as one tall photo and two small ones.
// It moves only when the customer swipes, presses an arrow or taps a photo.
import { useRef, useState } from 'react';
import { ArrowLeft, ArrowRight } from '@/components/icons';

export const SWIPE_FORMS = ['swipeStack', 'swipeMosaic'];
const SIZE = 6;
const SWIPE = 28; // px across before a drag counts as a swipe

/** The items as they come from the catalogue, six to a banner. A last one alone is left as a list of one. */
export const swipeGroups = (items) => Array.from({ length: Math.ceil(items.length / SIZE) }, (_, i) => items.slice(i * SIZE, (i + 1) * SIZE));

/**
 * @param {object} props
 * @param {{ current: object }} props.fronts  the item in front of each banner, kept while an item is open
 * @param {Function} props.press  LayoutPreview's own: a piece that opens its item
 * @param {Function} props.calories  an item's declared calories, when they are to be shown
 */
export default function SwipeBanner({ form, items, name, type, frame, fronts, press, photo, cost, calories }) {
  const key = items.map((x) => x.id).join(' ');
  const [frontId, setFrontId] = useState(() => fronts.current[key]);
  const at = Math.max(0, items.findIndex((x) => x.id === frontId));
  const front = items[at];
  const drag = useRef(null);
  const show = (i) => {
    const { id } = items[(i + items.length) % items.length];
    fronts.current[key] = id;
    setFrontId(id);
  };

  const move = (e) => {
    const d = drag.current;
    if (!d || d.swiped || e.pointerId !== d.id) return;
    if (!e.buttons) { drag.current = null; return; }
    const across = e.clientX - d.x;
    if (Math.abs(across) < SWIPE || Math.abs(across) <= Math.abs(e.clientY - d.y)) return;
    d.swiped = true;
    show(at + (across < 0 ? 1 : -1));
  };

  const words = (x) => <>
    <strong data-type={type}>{x.title}</strong>
    <span className="sfc-price">{cost(x)}</span>
    {calories(x) && <small>{calories(x)}</small>}
    {x.note && <small>{x.note}</small>}
  </>;

  return (
    <div className="sfc-swipe" data-form={form} data-frame={frame} data-count={Math.min(3, items.length)} role="group" aria-roledescription="carousel" aria-label={`${name}, ${items.length} items`}
      onPointerDown={(e) => { drag.current = e.button ? null : { id: e.pointerId, x: e.clientX, y: e.clientY, swiped: false }; }}
      onPointerMove={move}
      onPointerCancel={() => { drag.current = null; }}
      onDragStart={(e) => e.preventDefault()}
      // The click that ends a swipe opens nothing. A key press (detail 0) is never one.
      onClickCapture={(e) => { if (e.detail && drag.current?.swiped) { e.preventDefault(); e.stopPropagation(); } drag.current = null; }}>
      <div className="sfc-swipe-side">
        <small className="sfc-swipe-store">{name}</small>
        <div className="sfc-swipe-now" aria-live="polite">
          {press(front, words(front), 'sfc-swipe-words')}
          {/* Every item's words hold the space unseen, so the arrows stay put whichever is in front. */}
          {items.map((x) => <span key={x.id} className="sfl-item sfc-swipe-words sfc-swipe-room" aria-hidden="true">{words(x)}</span>)}
          <span className="sr-only">{at + 1} of {items.length}</span>
        </div>
        <div className="sfc-swipe-turn">
          <button type="button" aria-label="Previous item" onClick={() => show(at - 1)}><ArrowLeft size={20} /></button>
          <button type="button" aria-label="Next item" onClick={() => show(at + 1)}><ArrowRight size={20} /></button>
        </div>
      </div>
      {/* Every photo keeps its element, so it slides to its next place and is loaded before it is in front. */}
      <div className="sfc-swipe-photos">
        {items.map((x, i) => {
          const place = (i - at + items.length) % items.length;
          return press(x, photo(x, 'sfc-photo'), 'sfc-swipe-photo', {
            'data-place': Math.min(place, 3),
            'aria-label': `${place ? 'Show' : 'Open'} ${x.title}`,
            ...(place > 2 ? { 'aria-hidden': true, tabIndex: -1 } : {}),
            ...(place ? { onClick: () => show(i) } : {}),
          });
        })}
      </div>
    </div>
  );
}

/**
 * The flat shelf map: the shop's shelves with nothing on a GPU. It is the
 * default view, the floor for reduced motion, no WebGL2 and the Still tier,
 * and the view while the 3D loads.
 *
 * Each slot is one product: its picture, name, cedi price (the server's
 * priceGhs, "—" when it sent none), and its stock as bars. The bars come from
 * the server's stock figure; a product whose stock is not tracked shows a dash
 * and no bars, never an empty shelf or a zero. Low stock wears an amber clip,
 * a sold-out product a gap with a red clip. Tap a slot to open the product.
 */
import { AlertTriangle } from '@/components/icons';
import { fmtCedi } from '@/lib/commerceMoney';
import { initials, productPhoto } from '@/components/counter/ItemTile';
import { MAX_BARS, spokenSlot, stockDepth } from './shelfModel';
import './shelves.css';

function Slot({ product, selected, onSelect }) {
  const depth = stockDepth(product);
  const photo = productPhoto(product);
  const clip = depth.level === 'low' ? 'Low' : depth.level === 'empty' ? 'Sold out' : null;
  return (
    <button
      type="button"
      className="shelf-slot"
      data-testid={`slot-${product.id}`}
      data-level={depth.level}
      aria-pressed={selected}
      aria-label={spokenSlot(product)}
      onClick={() => onSelect(product.id)}
    >
      {clip && (
        <span className="shelf-slot__clip" data-level={depth.level} data-testid={`clip-${product.id}`}>
          <AlertTriangle size={11} strokeWidth={2} aria-hidden />{clip}
        </span>
      )}
      {photo
        ? <img className="shelf-slot__photo" src={photo.src} alt="" loading="lazy" />
        : <span className="shelf-slot__photo" aria-hidden>{initials(product.name)}</span>}
      <span className="shelf-slot__name">{product.name}</span>
      <span className="shelf-slot__price i-num">{product.priceGhs != null ? fmtCedi(product.priceGhs) : '—'}</span>
      <span className="shelf-slot__stock">
        {depth.level === 'unknown' ? (
          <span data-testid={`stock-${product.id}`}>—</span>
        ) : (
          <>
            <span className="shelf-bars" aria-hidden data-testid={`bars-${product.id}`} data-bars={depth.bars}>
              {Array.from({ length: MAX_BARS }, (_, i) => <i key={i} data-on={i < depth.bars ? '' : undefined} />)}
            </span>
            <span className="i-num" data-testid={`stock-${product.id}`}>{depth.qty}</span>
          </>
        )}
      </span>
      {product.isAvailable === false && <span className="shelf-slot__off">Off for customers</span>}
    </button>
  );
}

export default function FlatShelfMap({ aisles, selectedId, tier = 'still', onSelect }) {
  return (
    <div className="shelf-map" data-testid="shelf-map" data-tier={tier} role="group" aria-label="Shelves">
      {aisles.map((aisle) => (
        <section key={aisle.id} className="shelf-aisle" aria-label={`Aisle: ${aisle.name}`} data-testid={`aisle-${aisle.id}`}>
          <div className="shelf-aisle__name">{aisle.name}<span className="i-num">{aisle.count}</span></div>
          {aisle.shelves.map((shelf) => (
            <div key={shelf.id}>
              <div className="shelf-row">
                {shelf.slots.map((product) => (
                  <Slot key={product.id} product={product} selected={product.id === selectedId} onSelect={onSelect} />
                ))}
              </div>
              <div className="shelf-plank" aria-hidden />
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

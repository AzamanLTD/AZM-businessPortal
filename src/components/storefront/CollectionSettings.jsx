// src/components/storefront/CollectionSettings.jsx
// What a business decides about one product collection: its heading, its
// colours, how its cards look, and the items it recommends (src/lib/
// storefrontCollection.js says how each is saved). Picks come from the
// business's own catalogue; nothing here names an item that is not in it.
import { useId, useState } from 'react';
import { Button, Card } from '@/components/instrument';
import { ArrowDown, ArrowUp, Plus, X } from '@/components/icons';
import { useCollectionCatalogue } from '@/hooks/useCollectionCatalogue';
import { CARD_STYLES, MAX_HEADING, MAX_PICKS, PALETTES, cardStyleOf, collectionPrice, isOnSale, paletteOf, pickNote, picksOf } from '@/lib/storefrontCollection';

/** The settings drawn here, so the plain list of settings leaves them out. */
export const COLLECTION_KEYS = new Set(['title', 'palette', 'cardStyle', 'productIds']);

const TARGET = { minHeight: 48 };
const SHOWN = 8;

function Choice({ label, options, chosen, onChoose }) {
  const id = useId();
  return (
    <div className="i-field" role="group" aria-labelledby={id}>
      <span className="i-label" id={id}>{label}</span>
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))`, gap: 6 }}>
        {options.map(({ value, label: words, swatch }) => (
          <button
            key={value}
            type="button"
            aria-pressed={chosen === value}
            onClick={() => onChoose(value)}
            style={{
              ...TARGET, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '4px 6px', minWidth: 0,
              borderRadius: 'var(--r2)', background: 'var(--surface)', color: 'var(--text)', cursor: 'pointer', font: '600 var(--t-sm)/1.2 var(--font)',
              border: '1px solid var(--line-firm)', boxShadow: chosen === value ? 'inset 0 0 0 2px var(--accent-ink)' : 'none',
            }}
          >
            {swatch && <span aria-hidden="true" style={{ width: 16, height: 16, flexShrink: 0, borderRadius: 5, border: '1px solid var(--line-firm)', background: `linear-gradient(135deg, ${swatch.wash} 50%, ${swatch.ink} 50%)` }} />}
            {words}
          </button>
        ))}
      </div>
    </div>
  );
}

function Picks({ picks, catalogue, onChange }) {
  const [search, setSearch] = useState('');
  const { status, products, complete, message, retry } = catalogue;
  const nameOf = (id) => products.find((p) => p.id === id)?.name;
  const move = (from, to) => {
    const next = [...picks];
    next.splice(to, 0, next.splice(from, 1)[0]);
    onChange(next);
  };

  const words = search.trim().toLowerCase();
  const found = products
    .filter((p) => !picks.includes(p.id) && isOnSale(p))
    .filter((p) => !words || String(p.name).toLowerCase().includes(words))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const full = picks.length >= MAX_PICKS;

  return (
    <div className="i-field" style={{ gap: 10 }}>
      <span className="i-label">Recommended picks</span>
      <p className="i-field__hint" style={{ margin: 0 }}>
        {picks.length
          ? 'Customers see these, in this order.'
          : 'None chosen: customers see your catalogue in its own order.'}
      </p>

      {picks.length > 0 && (
        <ol aria-label="Chosen picks" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6 }}>
          {picks.map((id, i) => {
            const name = nameOf(id) || (status === 'loading' ? 'Loading…' : 'Unknown item');
            const note = status === 'ready' ? pickNote(id, products, complete) : null;
            return (
              <li key={id} style={{ border: '1px solid var(--line)', borderRadius: 'var(--r2)', padding: '6px 6px 6px 12px' }}>
                <div style={{ overflowWrap: 'anywhere', font: '600 var(--t-md)/1.3 var(--font)', paddingTop: 4 }}>{name}</div>
                {note && <div className="i-field__hint">{note}</div>}
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <Button variant="ghost" iconOnly icon={ArrowUp} style={{ height: 48, width: 48 }} disabled={i === 0} aria-label={`Move ${name} up`} onClick={() => move(i, i - 1)} />
                  <Button variant="ghost" iconOnly icon={ArrowDown} style={{ height: 48, width: 48 }} disabled={i === picks.length - 1} aria-label={`Move ${name} down`} onClick={() => move(i, i + 1)} />
                  <Button variant="ghost" iconOnly icon={X} style={{ height: 48, width: 48 }} aria-label={`Remove ${name} from picks`} onClick={() => onChange(picks.filter((p) => p !== id))} />
                </div>
              </li>
            );
          })}
        </ol>
      )}

      {status === 'loading' && <p className="i-small" role="status" style={{ margin: 0 }}>Loading your items…</p>}
      {status === 'failed' && (
        <div role="alert">
          <p className="i-small" style={{ margin: '0 0 8px' }}>Your items could not be loaded{message ? `: ${message}` : '.'}</p>
          <Button onClick={retry} style={TARGET}>Try again</Button>
        </div>
      )}
      {status === 'ready' && products.length === 0 && <p className="i-small" style={{ margin: 0 }}>Your catalogue is empty. Add items there first, then recommend them here.</p>}
      {status === 'ready' && products.length > 0 && (full
        ? <p className="i-small" role="status" style={{ margin: 0 }}>That is all {MAX_PICKS}. Remove one to choose another.</p>
        : (
          <>
            <input type="search" className="i-input" style={TARGET} aria-label="Find an item to recommend" placeholder="Find an item" value={search} onChange={(e) => setSearch(e.target.value)} />
            <ul aria-label="Items to recommend" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {found.slice(0, SHOWN).map((p) => (
                <li key={p.id}>
                  <button type="button" onClick={() => onChange([...picks, p.id])} aria-label={`Recommend ${p.name}`} style={{ ...TARGET, width: '100%', display: 'flex', alignItems: 'center', gap: 10, padding: '6px 4px', textAlign: 'left', background: 'transparent', color: 'var(--text)', border: 0, borderBottom: '1px solid var(--line)', cursor: 'pointer' }}>
                    <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{p.name}<span className="i-field__hint" style={{ display: 'block' }}>{collectionPrice(p)}</span></span>
                    <Plus size={16} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
            {found.length === 0 && <p className="i-small" style={{ margin: 0 }}>{words ? 'No item on sale has that name.' : 'Every item on sale is already picked.'}</p>}
            {found.length > SHOWN && <p className="i-field__hint" style={{ margin: 0 }}>{found.length - SHOWN} more. Type a name to find one.</p>}
            {!complete && <p className="i-field__hint" style={{ margin: 0 }}>Only your newest {products.length} items are listed.</p>}
          </>
        ))}
    </div>
  );
}

export default function CollectionSettings({ props, onChange, businessId }) {
  const catalogue = useCollectionCatalogue(businessId);
  const headingId = useId();
  return (
    <Card className="p-4 space-y-4">
      <div className="i-field">
        <label className="i-label" htmlFor={headingId}>Collection heading</label>
        <input id={headingId} type="text" className="i-input" style={TARGET} maxLength={MAX_HEADING} value={props.title ?? ''} placeholder="No heading" onChange={(e) => onChange({ title: e.target.value })} />
      </div>
      <Choice
        label="House colours"
        chosen={paletteOf(props) ? props.palette : 'store'}
        onChoose={(palette) => onChange({ palette })}
        options={[{ value: 'store', label: 'Store' }, ...Object.entries(PALETTES).map(([value, p]) => ({ value, label: p.label, swatch: p }))]}
      />
      <Choice label="Card layout" options={CARD_STYLES} chosen={cardStyleOf(props)} onChoose={(cardStyle) => onChange({ cardStyle })} />
      <Picks picks={picksOf(props)} catalogue={catalogue} onChange={(productIds) => onChange({ productIds })} />
    </Card>
  );
}

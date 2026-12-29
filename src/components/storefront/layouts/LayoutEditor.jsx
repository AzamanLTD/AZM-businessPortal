// Choosing a storefront layout and shaping it, beside a phone that shows it
// with the business's own content. It changes `blueprint.presentation` on the
// page only; Save experience is what sends it.
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Button, Failed, Input } from '@/components/instrument';
import { ArrowDown, ArrowUp, Check, Plus, X } from '@/components/icons';
import { safeImageUrl } from '@/lib/safeUrl';
import {
  DENSITIES, HEADING_MAX, MEDIA, PALETTES, SELECTION_MAX,
  arrange, brandTone, earlierLayoutOf, headingText, isPumpLayout, layoutItems, layoutOf, layoutsFor, newPresentation, paletteColours, picksItems,
} from '@/lib/storefrontPresentation';
import { fitStyling } from '@/lib/storefrontStyling';
import { studioBranch } from '@/lib/studioDraft';
import { accentColour, localStudioPreview, newComponents } from '@/lib/storefrontComponents';
import SectionControls from './SectionControls';
import ComponentControls from './ComponentControls';
import LayoutPreview from './LayoutPreview';
import StudioCanvas from './StudioCanvas';
import StyleControls from './StyleControls';
import { layoutFit } from '@/lib/layoutFit';
import LayoutSketch from './LayoutSketch';

const SHOP_TYPES = {
  RETAIL: { RETAIL_GROCERIES: 'Groceries', RETAIL_FASHION: 'Fashion', RETAIL_ELECTRONICS: 'Electronics', RETAIL_PHONES: 'Phones', RETAIL_FURNITURE: 'Furniture' },
  FOOD_BEVERAGE: { CAFE_COFFEE: 'Coffee and drinks', BAKERY: 'Bakery', RESTAURANT_FAST_FOOD: 'Fast food', RESTAURANT_STREET_FOOD: 'Street food', RESTAURANT_FINE_DINING: 'Fine dining' },
};
const TALL = { height: 'auto', minHeight: 48 };
const NEEDS_SECTIONS = ['aisles', 'counter', 'cafe', 'market', 'combos'];

/** One of a few, as a real radio: arrow keys move, the whole card is pressed. */
function Choice({ name, checked, onChoose, title, about, children }) {
  return (
    <label className="sfl-choice">
      <input type="radio" name={name} checked={checked} onChange={onChoose} />
      {children}
      <span>{title}{about && <small>{about}</small>}</span>
      {checked && about && <Check size={16} strokeWidth={2} className="sfl-tick" />}
    </label>
  );
}

function Choices({ legend, hint, options, value, onChange, mark }) {
  const name = useId();
  return (
    <fieldset>
      <legend>{legend}</legend>
      <div className="sfl-row-choices">
        {Object.entries(options).map(([key, option]) => <Choice key={key} name={name} title={option.title || option} checked={value === key} onChoose={() => onChange(key)}>{mark?.(key)}</Choice>)}
      </div>
      {hint && <p className="i-small" style={{ margin: '8px 0 0' }}>{hint}</p>}
    </fieldset>
  );
}

const Small = ({ item }) => { const src = safeImageUrl(item?.images[0]); return src ? <img src={src} alt="" /> : null; };

/** The pieces shown first, in order: up to twelve, taken from what is on sale. */
function Picks({ items, selection, onChange, noun, ready }) {
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const words = search.trim().toLowerCase();
  const found = items.filter((x) => !selection.includes(x.id) && x.title.toLowerCase().includes(words)).slice(0, 30);
  const swap = (i, j) => { const next = [...selection]; [next[i], next[j]] = [next[j], next[i]]; onChange(next); };
  return (
    <fieldset>
      <legend>Shown first ({selection.length} of {SELECTION_MAX})</legend>
      <p className="i-small" style={{ margin: '0 0 10px' }}>The first one leads the layout. Everything else you sell follows after these.</p>
      {selection.length > 0 && <ol className="sfl-picks">{selection.map((id, i) => {
        const item = items.find((x) => x.id === id);
        const title = item?.title || (ready ? 'Not on sale now' : 'Loading…');
        return <li key={id}><Small item={item} /><span>{title}{!item && ready && <small className="i-small" style={{ display: 'block' }}>Customers do not see it. Remove it, or put it back on sale.</small>}</span><div>
          <Button size="sm" variant="ghost" iconOnly icon={ArrowUp} aria-label={`Move ${title} up`} disabled={i === 0} onClick={() => swap(i, i - 1)} />
          <Button size="sm" variant="ghost" iconOnly icon={ArrowDown} aria-label={`Move ${title} down`} disabled={i === selection.length - 1} onClick={() => swap(i, i + 1)} />
          <Button size="sm" variant="ghost" iconOnly icon={X} aria-label={`Remove ${title}`} onClick={() => onChange(selection.filter((x) => x !== id))} />
        </div></li>;
      })}</ol>}
      {selection.length >= SELECTION_MAX ? <p className="i-small" style={{ margin: 0 }}>Twelve is the most. Remove one to add another.</p>
        : !adding ? <Button icon={Plus} style={TALL} disabled={!items.length} onClick={() => setAdding(true)}>Choose {noun}</Button>
          : <div>
            <div className="flex items-end gap-2"><div className="min-w-0 flex-1"><Input type="search" label={`Find ${noun}`} value={search} onChange={(e) => setSearch(e.target.value)} style={TALL} autoFocus /></div><Button style={TALL} onClick={() => { setAdding(false); setSearch(''); }}>Done</Button></div>
            <div className="sfl-found">{found.map((x) => <button key={x.id} type="button" aria-label={`Put ${x.title} first`} onClick={() => onChange([...selection, x.id])}><Small item={x} /><span>{x.title}</span><span className="i-small i-num" style={{ flex: 'none' }}>{x.price}</span><Plus size={16} /></button>)}
              {!found.length && <p className="i-small" role="status">{words ? `Nothing on sale matches “${search.trim()}”.` : 'Everything on sale is already chosen.'}</p>}</div>
          </div>}
    </fieldset>
  );
}

/** Why a Branch header names no branch, when it names none. */
const branchHint = ({ content, branchError }) => {
  if (branchError) return 'Your locations could not be read, so no branch is named under your business name.';
  if (!content.stations || content.stations.length === 1) return '';
  return content.stations.length ? 'You have several branches, so none is named under your business name.' : 'Publish a location in Locations to show its name under your business name.';
};

/**
 * @param {object} props
 * @param {object|null} props.value          blueprint.presentation, or null/undefined for none
 * @param {(value: object|null) => void} props.onChange
 * @param {object|null} props.styling        blueprint.styling, or null/undefined for the layout's own details
 * @param {(value: object|null) => void} props.onStyling
 * @param {object|null} props.components     blueprint.components (Shop and Eat), or null/undefined for a ready-made layout
 * @param {(value: object|null) => void} props.onComponents
 * @param {object} props.source              { state, content, notes, onRetry, error }: the business's own content
 */
export default function LayoutEditor({ category, value, onChange, styling, onStyling, components, onComponents, sections, onSections, business, source, detail, duration }) {
  const layouts = layoutsFor(category);
  const name = useId();
  const picker = useRef(null);
  const preview = useRef(null);
  const jump = (ref) => {
    ref.current?.focus({ preventScroll: true });
    ref.current?.scrollIntoView({ block: 'start' });
  };
  const [other, setOther] = useState('');
  const current = value ? layoutOf(category, value.template) : null;
  const earlier = value ? earlierLayoutOf(category, value.template) : null;
  const pump = isPumpLayout(value?.template);
  useEffect(() => { if (!value || other === value.template) setOther(''); }, [value, other]);

  // Components stand on a layout. One added only for that goes again with them,
  // and the merchant's own mix is there if they come back to it.
  const [mix, setMix] = useState(null);
  const [previewPage,setPreviewPage] = useState('store');
  const build = (on) => {
    if (on) {
      if (!value) onChange(mix?.under || newPresentation(suggested?.template || layouts[0].key));
      onComponents(mix?.components || newComponents(category));
      if (mix?.sections) onSections?.(mix.sections);
      setMix({ seeded: !value });
    } else {
      if (mix?.seeded) onChange(null);
      onComponents(null);
      setMix({ components, sections, under: mix?.seeded ? value : null });
    }
  };

  const items = useMemo(() => layoutItems(category, source.content), [category, source.content]);
  const branchLabel = studioBranch(components?.header, source.content?.stations);
  const set = (field, next) => onChange({ ...value, [field]: next });
  // The shaping stays while another layout is tried on.
  const choose = (template) => {
    onChange(value ? { ...value, template } : newPresentation(template));
    if (styling) onStyling(fitStyling(styling, template));
  };
  const clear = () => { onChange(null); if (styling) onStyling(null); };
  const sketch = paletteColours(value?.palette || 'forest', business);
  const compared = value && !components && other !== value.template ? layoutOf(category, other) : null;
  const phone = (presentation) => <LayoutPreview previewPage={components ? previewPage : 'store'} presentation={presentation} styling={fitStyling(styling, presentation.template)} components={components} sections={sections} category={category} business={business} content={source.content} detail={detail} state={source.state} duration={duration} />;
  const [preference, setPreference] = useState(null);
  const scope = JSON.stringify([business?.id, category]);
  const kind = preference?.scope === scope ? preference.value : '';
  const fit = layoutFit(category, kind || business?.subcategory, items, source);
  const suggested = fit && layoutOf(category, fit.template);
  const notes = [
    pump && 'Try it here: what you enter is not sent or saved. Customers type the pump number and name the fuel themselves, so no pump status, stock or pump price is shown.',
    ...(source.notes || []),
    (components || NEEDS_SECTIONS.includes(value?.template)) && !source.state && !source.error && items.length > 0 && !items.some((x) => x.group) && (components ? 'Put your items into sections in Products and they become the categories here.' : 'Put your items into sections in Products and this layout will use them.'),
    value?.template === 'route' && 'Trips record where they start and end, so only those two stops are shown.',
    value?.template === 'services' && !source.state && source.content.products?.some((p) => !p.locationId) && 'Products are listed under the station chosen as their branch. Some of yours have no branch, so they are not listed here.',
    value?.palette === 'brand' && !brandTone(business) && `You have not chosen a brand colour yet, so ${components ? 'a standard colour' : 'Ink'} is shown. Set one in the Brand kit in Storefront Editor.`,
  ].filter(Boolean);

  return (
    <section className="i-card" style={{ padding: 20 }} data-testid="layout-editor">
      <div className="mb-5">
        <h2 className="i-h3">Storefront layout</h2>
        <p className="i-small" style={{ margin: '4px 0 0' }}>How your page is arranged when a customer opens it. Each one is a different way to browse, shown here with your own content.</p>
      </div>
      <div className="sfl-editor" data-compare={compared ? '' : undefined}>
        <div className="sfl-controls" style={{ '--tone': sketch.tone, '--wash': sketch.wash }}>
          {picksItems(category) && <Choices legend="Page design" options={{ layout: 'Ready-made layout', components: 'Build from components' }} value={components ? 'components' : 'layout'} onChange={(v) => build(v === 'components')} />}
          {components && <button type="button" className="sfc-jump" ref={picker} onClick={() => jump(preview)}>Jump to preview</button>}
          {components && onSections && <SectionControls key={business?.id} businessId={business?.id} category={category} value={sections} onChange={onSections} items={items} />}
          {components ? <ComponentControls category={category} value={components} onChange={onComponents} hints={{ header: components.header === 'split' ? branchHint(source) : '' }} /> : <fieldset>
            <legend>Choose a layout</legend>
            {SHOP_TYPES[category] && <label className="i-small" style={{ display: 'block', marginBottom: 12 }}>
              What do you mainly sell?
              <select className="i-input" style={TALL} value={kind} onChange={(e) => setPreference({ scope, value: e.target.value })}>
                <option value="">Use my catalogue</option>
                {Object.entries(SHOP_TYPES[category]).map(([key, title]) => <option key={key} value={key}>{title}</option>)}
              </select>
              Only helps suggest a layout here. Your business details stay the same.
            </label>}
            {category !== 'FUEL' && <div className="sfl-fit i-small" aria-live="polite">
              {suggested && <span data-testid="layout-fit">Try <strong>{suggested.title}</strong>. {fit.reason}</span>}
            </div>}
            <div className="sfl-gallery">
              <Choice name={name} checked={!value} title="No layout" about="Keep the page customers have today." onChoose={clear} />
              {layouts.map((l) => <Choice key={l.key} name={name} checked={value?.template === l.key} title={l.title} about={l.about} onChoose={() => choose(l.key)}><LayoutSketch template={l.key} /></Choice>)}
              {earlier && <Choice name={name} checked title={earlier.title} about="Your saved layout, from an earlier set. It stays until you choose another and save." onChoose={() => {}}><LayoutSketch template={earlier.key} /></Choice>}
            </div>
          </fieldset>}
        </div>
        <div className="sfl-stage" data-compare={compared ? '' : undefined}>
          {!value ? <p className="i-small" style={{ margin: 0, padding: 20, border: '1px dashed var(--line-firm)', borderRadius: 'var(--r4)' }}>Choose a layout to see it here with your own content. Customers see no change until you save and then publish from Storefront Editor.</p>
            : <>
              <section>
                <div className="sfl-stage-head"><strong className="i-strong">{components ? 'Your storefront' : current?.title || value.template}</strong>
                  {components && <button type="button" className="sfc-jump" ref={preview} onClick={() => jump(picker)}>Edit parts</button>}
                  {!components && <select className="i-input" aria-label="Compare with" value={compared ? other : ''} onChange={(e) => setOther(e.target.value)} style={{ ...TALL, width: 'auto', appearance: 'auto', cursor: 'pointer' }}>
                    <option value="">Compare with…</option>
                    {[...layouts, compared].filter((l, i, all) => l && l.key !== value.template && all.indexOf(l) === i).map((l) => <option key={l.key} value={l.key}>{l.title}</option>)}
                  </select>}
                </div>
                {components && <label className="sfc-preview-picker">Preview screen
                  <select className="i-input" style={TALL} value={previewPage} onChange={e=>setPreviewPage(e.target.value)}>
                    <option value="store">Storefront</option>
                    <option value="detail">Product detail</option>
                    <option value="basket">Basket</option>
                    <option value="checkout">Checkout</option>
                    <option value="receipt">Order confirmation</option>
                    <option value="discovery">Discovery</option>
                  </select>
                </label>}
                {localStudioPreview() &&
                  ['RETAIL', 'FOOD_BEVERAGE'].includes(category) && !compared &&
                  (!components || previewPage === 'store') && !source.state && !source.error &&
                  source.fitPending === false && source.content?.complete === true && Array.isArray(source.content.sections) &&
                  !source.branchError && branchLabel !== null &&
                  items.length > 0 && items.length <= 500
                  ? <StudioCanvas key={scope} draft={{
                      category, business, presentation: value, styling: fitStyling(styling, value.template),
                      components, sections, products: source.content.products, items, branchLabel,
                    }}>{phone(value)}</StudioCanvas>
                  : phone(value)}
              </section>
              {compared && <section>
                <div className="sfl-stage-head"><strong className="i-strong">{compared.title}</strong><Button style={TALL} onClick={() => { const was = value.template; choose(other); setOther(was); }}>Use this one</Button></div>
                {phone({ ...value, template: other })}
              </section>}
              {(notes.length > 0 || source.error) && <div style={{ gridColumn: '1 / -1' }}>
                {source.error && <Failed inline title={source.error} onRetry={source.onRetry} />}
                {notes.map((note) => <p key={note} className="i-small" style={{ margin: '0 0 6px' }}>{note}</p>)}
              </div>}
            </>}
        </div>
        {value && <div className="sfl-controls sfl-shaping">
          <Input label="Heading" maxLength={HEADING_MAX} value={value.heading} placeholder={(components ? arrange(items, value.selection)[0]?.title : current?.heading) || 'None'} style={TALL}
            hint={`${value.heading.length} of ${HEADING_MAX}. ${components ? 'Shown on the banner. Left empty, it names the first item.' : current?.heading ? 'Left empty, the layout uses its own.' : 'Left empty, none is shown.'}`}
            onChange={(e) => set('heading', headingText(e.target.value))} />
          {picksItems(category) && <Picks items={items} selection={value.selection} onChange={(next) => set('selection', next)} noun={category === 'RETAIL' ? 'products' : 'dishes'} ready={!source.state} />}
          <Choices legend="Colour" options={PALETTES} value={value.palette} onChange={(v) => set('palette', v)}
            mark={(key) => { const c = components ? { tone: accentColour(key, business, category), wash: accentColour(key, business, category) } : paletteColours(key, business); return <i className="sfl-swatch" aria-hidden="true"><b style={{ background: c.tone }} /><b style={{ background: c.wash }} /></i>; }} />
          {!components && <div className="sfl-pair">
            {!pump && <Choices legend="Picture shape" options={MEDIA} value={value.media} onChange={(v) => set('media', v)}
              hint={current && !current.pictures ? 'This layout lists in words. The shape is used once an item is open.' : ''}
              mark={(key) => <i className="sfl-shape" aria-hidden="true" style={{ aspectRatio: { square: '1', portrait: '4 / 5', landscape: '4 / 3' }[key] }} />} />}
            <Choices legend="Spacing" options={DENSITIES} value={value.density} onChange={(v) => set('density', v)} />
          </div>}
          {!pump && !components && <StyleControls Choices={Choices} styling={styling} template={value.template} category={category} items={items} onChange={onStyling} />}
          <label className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3" style={{ border: '1px solid var(--line)', borderRadius: 'var(--r4)', minHeight: 48 }}>
            <span className="i-text" style={{ color: 'var(--text)' }}>{pump ? 'Show the branch address' : 'Show descriptions'}</span>
            <input type="checkbox" checked={value.showDescription} onChange={(e) => set('showDescription', e.target.checked)} style={{ width: 18, height: 18, flex: 'none', accentColor: 'var(--accent-ink)' }} />
          </label>
        </div>}
      </div>
    </section>
  );
}

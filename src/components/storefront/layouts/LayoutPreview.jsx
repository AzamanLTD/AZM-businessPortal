// The storefront a customer opens, in one of the layouts, drawn from what
// the business has on the server. Every layout is its own arrangement; they
// share only an item's picture and the page an item opens into. Nothing here
// buys or books, and nothing is invented to fill a space.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, BedDouble, BusFront, ChevronRight, Clock, Fuel, MapPin, Phone, Plus, Search, ShoppingBag, UtensilsCrossed } from '@/components/icons';
import { safeImageUrl } from '@/lib/safeUrl';
import { studioBranch } from '@/lib/studioDraft';
import { arrange, isPumpLayout, layoutItems, layoutOf, paletteColours, picksItems } from '@/lib/storefrontPresentation';
import { priceOnPhoto, stylingFits } from '@/lib/storefrontStyling';
import { contrastingInk, lightAccent } from './SectionControls';
import { accentColour, componentsFit } from '@/lib/storefrontComponents';
import ComponentStore, { ComponentHeader, Leads } from './ComponentStore';
import PumpPreview from './PumpPreview';
import './layouts.css';

const VERTICAL = {
  RETAIL: { word: 'Shop', icon: ShoppingBag, empty: 'No products are on sale yet. Add some in Products.', next: 'Next, the customer chooses options before adding to the bag.' },
  FOOD_BEVERAGE: { word: 'Eat', icon: UtensilsCrossed, empty: 'No dishes are on the menu yet. Add some in Products.', next: 'Next, the customer confirms options before adding to the tray.' },
  HOSPITALITY: { word: 'Stay', icon: BedDouble, empty: 'No rooms can be shown yet. Add some in Hotel Rooms.', next: 'Next, the customer chooses dates to check availability.' },
  LOGISTICS: { word: 'Ride', icon: BusFront, empty: 'No departures are ahead. Schedule one in Transit Trips.', next: 'Next, the customer checks the departure before choosing a seat.' },
  FUEL: { word: 'Fuel', icon: Fuel, empty: 'No stations are published yet. Add one in Locations.', next: 'The customer checks the hours before travelling.' },
};
// What a customer can need of a station, each from a field it really has.
const NEEDS = [
  { key: 'directions', title: 'Get directions', icon: MapPin, has: (x) => x.directions, says: (x) => x.address },
  { key: 'call', title: 'Call a station', icon: Phone, has: (x) => x.phone, says: (x) => x.phone },
  { key: 'hours', title: 'Opening hours', icon: Clock, has: (x) => x.price !== '—', says: (x) => x.price },
  { key: 'shop', title: 'Buy in store', icon: ShoppingBag, has: (x) => x.products.length > 0 },
];
const RATIO = { square: '1', portrait: '4 / 5', landscape: '4 / 3' };
const PAGE = 24;
const RAIL = 12;

/**
 * An item's figure in the words the customer's app prints. The portal's own
 * figure stays as it is in item.price: a dash, or "Base" for a product with choices.
 */
function figureOf(item, category) {
  const { price } = item;
  if (item.products) return price; // a station's figure is its hours
  if (category === 'LOGISTICS') return price === '—' ? 'Fare at booking' : `From ${price}`;
  return price === '—' ? 'Price unavailable' : item.previewPrice ?? price;
}

/** A figure with its currency and amount held on one line. The words stay exactly as they are. */
const held = (figure) => String(figure).split(/(GH₵ [\d.,]+)/).map((part, i) => (i % 2 ? <span key={i} className="sfl-sum">{part}</span> : part));

const groupsOf = (items) => [...new Set(items.map((x) => x.group))].filter(Boolean);
const inGroup = (items, group) => (group ? items.filter((x) => x.group === group) : items);

function Picture({ item, icon: Icon, className = '' }) {
  const [broken, setBroken] = useState('');
  const src = safeImageUrl(item.images[0]);
  const look = `${className}${item.note === 'Sold out' ? ' sfl-pic--off' : ''}`;
  return src && src !== broken
    ? <img className={`sfl-pic ${look}`} src={src} alt="" loading="lazy" onError={() => setBroken(src)} />
    : <span className={`sfl-pic sfl-pic--none ${look}`}><Icon size={28} strokeWidth={1.5} /></span>;
}

/** A list that grows on request: a catalogue can hold hundreds of products. */
function Grow({ items, children }) {
  const [shown, setShown] = useState(PAGE);
  return <>
    {children(items.slice(0, shown))}
    {items.length > shown && <button type="button" className="sfl-more" onClick={() => setShown((n) => n + PAGE)}>Show {Math.min(PAGE, items.length - shown)} more</button>}
  </>;
}

/**
 * @param {object} props
 * @param {object} props.presentation   the layout as saved: { template, palette, heading, … }
 * @param {object|null} [props.styling] how its details are drawn: { price, heading, label, photo }; none keeps the layout's own
 * @param {object|null} [props.components] the parts the page is built from; they draw it in place of the layout
 * @param {string} props.category       the server's category
 * @param {object} props.business       the business profile: name, logo, brand colour
 * @param {object} props.content        { products, sections, rooms, trips, stations }
 * @param {object} [props.detail]       blueprint.detail: what an opened item shows
 * @param {'loading'|'failed'|''} [props.state]
 */
export default function LayoutPreview({ previewPage='store', presentation, styling, components, sections, category, business, content, detail, state = '', duration = 220 }) {
  const { template, heading, selection, media, density, showDescription } = presentation;
  const vertical = VERTICAL[category];
  const Icon = vertical.icon;
  const layout = layoutOf(category, template);
  const parts = componentsFit(components, category) ? components : null;
  const look = parts ? JSON.stringify([parts, sections]) : template;
  const style = !parts && stylingFits(styling, template) ? styling : null;
  const bare = style?.photo === 'hidden';
  const [group, setGroup] = useState('');
  const [place, setPlace] = useState(0);
  const [openId, setOpenId] = useState(null);
  const [sampleId,setSampleId] = useState('');
  useEffect(()=>{ setOpenId(null); setLeads(''); if(screen.current) screen.current.scrollTop=0; },[previewPage]);
  const [search, setSearch] = useState('');
  // Only a page built from components: its search is open, and where a header button leads.
  const [finding, setFinding] = useState(false);
  const [leads, setLeads] = useState('');
  const drawn = useRef('');
  const fronts = useRef({});
  const screen = useRef(null);
  const left = useRef({ scroll: 0, id: null });

  const all = useMemo(() => layoutItems(category, content), [category, content]);
  const items = useMemo(() => (picksItems(category) ? arrange(all, selection) : all), [all, category, selection]);
  const open = items.find((x) => x.id === openId) || null;

  useEffect(() => { setGroup(''); setPlace(0); setOpenId(null); setSearch(''); setFinding(false); setLeads(''); if (screen.current) screen.current.scrollTop = 0; }, [template, Boolean(parts)]);
  // Another part chosen while an item is open closes it, so that the change is seen.
  useEffect(() => { setOpenId(null); setLeads(''); }, [look]);
  // A piece put first is the piece on show.
  const lead = items[0]?.id;
  useEffect(() => { setPlace(0); }, [lead]);
  // Into an item, and back to where the customer was. Another layout chosen
  // while an item is open closes it without moving the focus off that choice.
  const entered = useRef('');
  useLayoutEffect(() => {
    const el = screen.current;
    if (!el) return;
    if (openId) {
      if (entered.current) return;
      entered.current = look;
      el.scrollTop = 0;
      el.querySelector('[data-back]')?.focus({ preventScroll: true });
    } else if (entered.current) {
      const same = entered.current === look;
      entered.current = '';
      if (!same) return;
      el.scrollTop = left.current.scroll;
      // The same item can be a banner and a card: back to the one that was pressed.
      const pieces = [...el.querySelectorAll('[data-item]')].filter((b) => b.dataset.item === String(left.current.id));
      (pieces.find((b) => b.className === left.current.piece) || pieces[0])?.focus({ preventScroll: true });
    }
  }, [openId, look]);

  const colours = paletteColours(presentation.palette, business);
  const name = business?.businessName || 'Your business';
  const logo = safeImageUrl(business?.logoUrl);
  const title = heading.trim() || layout?.heading || '';
  const main = items[place % Math.max(1, items.length)];
  const cost = (x) => figureOf(x, category);
  const about = (x) => (showDescription && x.description ? <p>{x.description}</p> : null);

  // ── The pieces an arrangement is made from ────────────────────────────────
  const press = (x, inner, className = '', more) => (
    <button key={`${className}:${x.id}`} type="button" data-item={x.id} className={`sfl-item ${className}`}
      onClick={() => { left.current = { scroll: screen.current?.scrollTop || 0, id: x.id, piece: `sfl-item ${className}` }; setLeads(''); setOpenId(x.id); }} {...more}>{inner}</button>
  );
  const photo = (x, className = '') => <Picture item={x} icon={Icon} className={className} />;
  const pic = (x, className = '') => (bare ? null : photo(x, className));
  const priced = (x) => <span className="sfl-price">{held(cost(x))}{x.note === 'Sold out' && <em> · Sold out</em>}</span>;

  // ── The same pieces with the merchant's own styling ───────────────────────
  // A figure is only moved, never reworded. One meant for the photo is under
  // the name of an item that has no photo.
  const onPhoto = (x) => priceOnPhoto(style) && x.price !== '—' && Boolean(safeImageUrl(x.images[0]));
  const priceAt = (x) => (onPhoto(x) ? 'photo' : priceOnPhoto(style) ? 'under' : style.price);
  const figure = (x) => (x.products ? <>{x.price === '—' ? 'Hours not set' : x.price}<small className="sr-only">Hours today</small></> : priced(x));
  const shot = (x, className = '') => (bare ? null
    : <span className={`sfl-shot ${className}`}>{photo(x)}{onPhoto(x) && <span className={`sfl-price-${style.price}`}>{cost(x)}</span>}</span>);
  const label = (x, at) => {
    const says = style.label === 'category' ? x.kind : style.label === 'numbered' ? String(at + 1).padStart(2, '0') : '';
    // Preserve a word boundary for copied text when a numbered label follows a price.
    return says ? <span className="sfl-label">{' '}{says}{' '}</span> : null;
  };
  /** An item's words. What its label already says is not said again under the name. */
  const words = (x, { name: called = x.title, sub = '', as: Name = 'b', at = items.indexOf(x) } = {}) => {
    const place = priceAt(x);
    const cost = <span className="sfl-cost">{figure(x)}</span>;
    return <span className="sfl-words">
      {label(x, at)}
      <span className="sfl-name"><Name>{called}</Name>{place === 'aligned' && cost}</span>
      {place === 'under' && cost}
      {place === 'photo' && <span className="sfl-price-fallback">{held(figureOf(x, category))}</span>}
      {place === 'photo' && x.note === 'Sold out' && <small>Sold out</small>}
      {sub && !(style.label === 'category' && sub === x.kind) && <small>{sub}</small>}
      {showDescription && x.description && x.description !== sub && <small className="sfl-about">{x.description}</small>}
      {place === 'below' && cost}
    </span>;
  };
  const styledCard = (x, sub) => press(x, <>{shot(x, 'sfl-media')}{words(x, { sub })}</>, 'sfl-card');
  const styledLine = (x, more) => press(x, <>{pic(x)}{words(x, more)}<ChevronRight size={16} /></>, 'sfl-line');
  /** The opening picture. Its words leave the photo when a price is on it, and stand on the colour when there is none. */
  const styledCover = (x, inner) => {
    const apart = bare || style?.photo === 'whole' || onPhoto(x);
    return press(x, <>{apart ? shot(x, 'sfl-opening') : photo(x)}<span className="sfl-legend"><span className="sfl-tag">{name}</span><strong className="sfl-serif">{title}</strong>{inner}</span></>, apart ? 'sfl-cover sfl-cover--apart' : 'sfl-cover');
  };

  const card = (x) => (style ? styledCard(x) : press(x, <>{pic(x, 'sfl-media')}<b>{x.title}</b>{priced(x)}</>, 'sfl-card'));
  const grid = (list) => <div className="sfl-grid">{list.map(card)}</div>;
  const rail = (list) => <div className="sfl-rail">{list.slice(0, RAIL).map(card)}</div>;
  const line = (x, small = x.group) => (style ? styledLine(x, { sub: small }) : press(x, <>{pic(x)}<strong>{x.title}{small && <small>{small}</small>}</strong>{priced(x)}<ChevronRight size={16} /></>, 'sfl-line'));
  const cta = (x, words) => press(x, <><span>{words}</span><ArrowRight size={18} /></>, 'sfl-cta');
  const groups = groupsOf(items);
  const chosen = groups.includes(group) ? group : groups[0] || '';
  const tab = (g, on, act) => <button key={g} type="button" aria-pressed={on} className="sfl-tab" onClick={act}>{g}</button>;
  const tabs = groups.length > 1 && <div className="sfl-tabs">{groups.map((g) => tab(g, g === chosen, () => setGroup(g)))}</div>;
  const inChosen = inGroup(items, chosen);
  const next = (list = items) => list.length > 1 && <button type="button" className="sfl-pill" onClick={() => setPlace((n) => (n + 1) % list.length)}>Next <ArrowRight size={16} /></button>;
  const cover = (x, words) => press(x, <>{pic(x)}<span className="sfl-legend"><span className="sfl-tag">{name}</span><strong className="sfl-serif">{words}</strong><span>{x.title} · {cost(x)}</span></span></>, 'sfl-cover');
  const head = (tone, more) => <header className={`sfl-pad sfl-${tone}`}><h3>{title}</h3>{more}</header>;

  // ── The arrangements ──────────────────────────────────────────────────────
  const LAYOUT = {
    lookbook: () => <>
      {style ? styledCover(items[0], words(items[0])) : cover(items[0], title)}
      {items.length > 1 && <section className="sfl-pad"><span className="sfl-tag">The edit</span><h4>More to explore</h4>{rail(items.slice(1))}</section>}
    </>,
    drop: () => <>
      <section className="sfl-pad sfl-tone"><h3 className="sfl-poster">{title}</h3>{press(items[0], style ? <>{shot(items[0], 'sfl-media')}{words(items[0])}</> : <>{pic(items[0], 'sfl-media')}<span className="sfl-row"><b>{items[0].title}</b><span>{cost(items[0])}</span></span></>, 'sfl-launch')}</section>
      {items.length > 1 && <section className="sfl-pad"><h4>More from the collection</h4>{rail(items.slice(1))}</section>}
    </>,
    aisles: () => <>{head('wash', tabs)}<section className="sfl-pad"><Grow key={chosen} items={inChosen}>{grid}</Grow></section></>,
    catalogue: () => {
      const found = items.filter((x) => x.title.toLowerCase().includes(search.trim().toLowerCase()));
      return <>
        <header className="sfl-pad sfl-search"><h3>{title}</h3><label><Search size={18} /><input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search this shop" aria-label="Search this shop" /></label></header>
        <section className="sfl-pad">{found.length ? <Grow key={search} items={found}>{(list) => list.map((x) => line(x))}</Grow> : <p role="status">Nothing here is called “{search.trim()}”.</p>}</section>
      </>;
    },
    spotlight: () => <>
      <section className="sfl-pad sfl-wash">
        {title && <p className="sfl-tag">{title}</p>}
        <div className="sfl-row"><span className="sfl-tag">{(place % items.length) + 1} of {items.length}</span>{next()}</div>
        {style ? <>{!bare && press(main, shot(main, 'sfl-media'))}{words(main, { as: 'h3' })}{cta(main, 'Review')}</>
          : <>{press(main, pic(main, 'sfl-media'))}<h3 className="sfl-serif">{main.title}</h3>{about(main)}{cta(main, `Review · ${cost(main)}`)}</>}
      </section>
      {bare ? <div className="sfl-pad"><div className="sfl-tabs">{items.slice(0, RAIL).map((x, i) => tab(x.title, x === main, () => setPlace(i)))}</div></div>
        : <div className="sfl-pad sfl-thumbs">{items.slice(0, RAIL).map((x, i) => <button key={x.id} type="button" aria-label={`Look at ${x.title}`} aria-pressed={x === main} onClick={() => setPlace(i)}>{pic(x)}</button>)}</div>}
    </>,
    boutique: () => <>
      <section className="sfl-pad sfl-wash"><h3 className="sfl-serif">{title}</h3><p>{!style || priceOnPhoto(style) ? 'Tap a price to explore' : 'Tap a piece to explore'}</p>
        {bare ? grid(items.slice(0, 3)) : <div className="sfl-board" data-count={Math.min(3, items.length)} data-words={style ? '' : undefined}>{items.slice(0, 3).map((x) => press(x, style ? <>{shot(x)}{words(x)}</> : <>{pic(x)}<span className="sfl-ticket" aria-hidden="true">{cost(x)}</span><span className="sr-only">{x.title}, {cost(x)}</span></>))}</div>}
      </section>
      {items.length > 3 && <section className="sfl-pad"><Grow items={items.slice(3)}>{grid}</Grow></section>}
    </>,
    dishbook: () => <>
      {style ? styledCover(main) : cover(main, title)}
      <section className="sfl-pad"><div className="sfl-row"><span className="sfl-tag">Plate {(place % items.length) + 1} of {items.length}</span>{next()}</div>{style ? <>{words(main, { as: 'h3' })}{cta(main, 'See dish')}</> : <><h3>{main.title}</h3>{about(main)}{cta(main, `See dish · ${cost(main)}`)}</>}</section>
    </>,
    counter: () => <>
      {head('wash', tabs)}
      <section className="sfl-pad"><Grow key={chosen} items={inChosen}>{(list) => list.map((x) => (style ? styledLine(x) : press(x, <>{pic(x)}<strong>{x.title}{showDescription && x.description && <small>{x.description}</small>}{x.note === 'Sold out' && <small>Sold out</small>}</strong><span className="sfl-chip">{held(cost(x))}</span></>, 'sfl-line sfl-line--till')))}</Grow><p className="sfl-meta">Select a dish for choices and quantity.</p></section>
    </>,
    tasting: () => <section className="sfl-paper">
      <header><span className="sfl-tag">{name}</span><h3 className="sfl-serif">{title}</h3></header>
      <Grow items={items}>{(list) => list.map((x, i) => press(x, style ? words(x) : <><span className="sfl-dots"><b><i>{String(i + 1).padStart(2, '0')}</i>{x.title}</b><span>{cost(x)}</span></span>{showDescription && x.description && <em>{x.description}</em>}</>, 'sfl-course'))}</Grow>
    </section>,
    combos: () => {
      const mains = inGroup(items, items[0].group);
      const first = mains[place % mains.length];
      const others = items.filter((x) => x.group !== first.group);
      const beside = (others.length ? others : items.filter((x) => x !== first)).slice(0, 6);
      return <>
        {head('tone')}
        <section className="sfl-pad"><div className="sfl-row"><span className="sfl-tag">Start with</span>{next(mains)}</div>
          <div className="sfl-start">{line(first, showDescription && !style ? first.description : first.group)}</div>
          {beside.length > 0 && <><div className="sfl-plus"><Plus size={18} /></div><h4>Pair with</h4>{grid(beside)}<p className="sfl-meta">Each dish keeps its own price.</p></>}
        </section>
      </>;
    },
    cafe: () => <>
      <header className="sfl-pad sfl-tone"><h3 className="sfl-serif">{title}</h3>{tabs}</header>
      <section className="sfl-pad"><Grow key={chosen} items={inChosen}>{(list) => Array.from({ length: Math.ceil(list.length / 2) }, (_, i) => <div key={i} className="sfl-shelf">{list.slice(i * 2, i * 2 + 2).map(card)}</div>)}</Grow></section>
    </>,
    market: () => {
      const stalls = groups.length ? groups : [''];
      const go = (i) => { const el = screen.current; const at = el?.querySelector(`[data-stall="${i}"]`); if (at) el.scrollTop += at.getBoundingClientRect().top - el.getBoundingClientRect().top - 4; };
      return <>
        {head('wash', groups.length > 1 && <div className="sfl-tabs">{groups.map((g, i) => <button key={g} type="button" className="sfl-tab" onClick={() => go(i)}>{g}</button>)}</div>)}
        {stalls.map((g, i) => <section key={g} data-stall={i} className="sfl-pad sfl-stall">{g && <h4>{g}<small>{inGroup(items, g).length}</small></h4>}{rail(inGroup(items, g))}</section>)}
      </>;
    },
    tower: () => <>
      {head('tone', <div className="sfl-tower">{[...groups].reverse().map((g) => <button key={g} type="button" aria-pressed={g === chosen} onClick={() => setGroup(g)}><b>{g}</b><span aria-hidden="true">{inGroup(items, g).slice(0, 7).map((x) => <i key={x.id} />)}</span><span className="sr-only">{inGroup(items, g).length} rooms</span></button>)}</div>)}
      <section className="sfl-pad"><h4>{chosen}</h4><Grow key={chosen} items={inChosen}>{(list) => list.map((x) => line(x, x.note))}</Grow></section>
    </>,
    villas: () => <>
      {head('wash')}
      <section className="sfl-pad"><Grow items={items}>{(list) => <div className="sfl-grid">{list.map((x) => (style ? styledCard(x, x.note || '—') : press(x, <>{pic(x, 'sfl-media')}<b>{x.title}</b><small>{x.note || '—'}</small>{showDescription && x.description && <small>{x.description}</small>}{priced(x)}</>, 'sfl-card sfl-card--stay')))}</div>}</Grow></section>
    </>,
    retreat: () => <>
      {style ? styledCover(main) : cover(main, title)}
      <section className="sfl-pad">{style ? <>{items.length > 1 && <div className="sfl-row"><span className="sfl-tag">Stay {(place % items.length) + 1} of {items.length}</span>{next()}</div>}{words(main, { as: 'h3', sub: main.note })}</>
        : <><div className="sfl-row"><h3>{main.title}</h3>{next()}</div><span className="sfl-tag">{main.note}</span>{about(main)}</>}{cta(main, 'Explore this stay')}</section>
    </>,
    departures: () => {
      const from = [...new Set(items.map((x) => x.origin))];
      const days = [...new Set(items.map((x) => x.day))];
      return <>
        <header className="sfl-pad sfl-tone">{from.length === 1 && <span className="sfl-tag">Leaving {from[0]}</span>}<h3 className="sfl-poster">{title}</h3></header>
        <section className="sfl-pad"><Grow items={items}>{(list) => days.filter((d) => list.some((x) => x.day === d)).map((d) => <div key={d}><h4 className="sfl-day">{d}</h4>{list.filter((x) => x.day === d).map((x) => press(x, <><strong className="sfl-clock">{x.time}</strong>{style ? words(x, { name: from.length === 1 ? x.destination : x.title, sub: x.note }) : <span><b>{from.length === 1 ? x.destination : x.title}</b><small>{held(cost(x))}{x.note && ` · ${x.note}`}</small>{showDescription && x.description && <small>{x.description}</small>}</span>}<ChevronRight size={18} /></>, 'sfl-departure'))}</div>)}</Grow></section>
      </>;
    },
    route: () => {
      const routes = [...new Set(items.map((x) => x.title))];
      const on = routes.includes(group) ? group : routes[0];
      const trips = items.filter((x) => x.title === on);
      return <>
        {head('wash', routes.length > 1 && <div className="sfl-tabs">{routes.map((r) => tab(r, r === on, () => setGroup(r)))}</div>)}
        <section className="sfl-pad"><ol className="sfl-trail"><li><b>{trips[0].origin}</b><small>Departs</small></li><li><b>{trips[0].destination}</b><small>Arrives</small></li></ol>
          <h4>Choose a departure</h4><Grow key={on} items={trips}>{(list) => list.map((x) => cta(x, style ? words(x, { name: `${x.day}, ${x.time}`, sub: x.note }) : `${x.day}, ${x.time} · ${cost(x)}`))}</Grow></section>
      </>;
    },
    fleet: () => {
      const vehicles = [...new Set(items.map((x) => x.vehicle))];
      const on = vehicles.includes(group) ? group : vehicles[0];
      const trips = items.filter((x) => x.vehicle === on);
      return <>
        <section className={bare ? 'sfl-cover sfl-cover--apart' : 'sfl-cover'}>{pic(trips[0])}<div className="sfl-legend"><span className="sfl-tag">{title}</span><h3 className="sfl-serif">{on}</h3></div></section>
        <section className="sfl-pad">{vehicles.length > 1 && <div className="sfl-tabs">{vehicles.map((v) => tab(v, v === on, () => setGroup(v)))}</div>}
          <h4>Its departures</h4><Grow key={on} items={trips}>{(list) => list.map((x) => press(x, style ? <>{words(x, { sub: `${x.day}, ${x.time}` })}<ChevronRight size={16} /></> : <><strong>{x.title}<small>{x.day}, {x.time}</small></strong>{priced(x)}<ChevronRight size={16} /></>, 'sfl-line'))}</Grow></section>
      </>;
    },
    station: () => <>
      <section className="sfl-pad sfl-tone"><span className="sfl-tag">{title || 'Service station'}</span>{style ? words(main, { as: 'h3' }) : <><h3 className="sfl-poster">{main.title}</h3>
        <p className="sfl-hours">{main.price}<small>Hours today</small></p>{about(main)}</>}<div className="sfl-row">{press(main, <>Station details <ArrowRight size={16} /></>, 'sfl-pill')}{next()}</div></section>
      {items.length > 1 && <section className="sfl-pad"><h4>Other locations</h4>{items.filter((x) => x !== main).map((x) => line(x))}</section>}
    </>,
    services: () => {
      const needs = NEEDS.filter((n) => items.some(n.has));
      const need = needs.find((n) => n.key === group) || needs[0];
      const able = need ? items.filter(need.has) : items;
      return <>
        {head('wash', needs.length > 0 && <div className="sfl-needs">{needs.map((n) => <button key={n.key} type="button" aria-pressed={n === need} onClick={() => setGroup(n.key)}><n.icon size={22} strokeWidth={1.6} /><b>{n.title}</b><small>{items.filter(n.has).length === 1 ? '1 station' : `${items.filter(n.has).length} stations`}</small></button>)}</div>)}
        <section className="sfl-pad">{need?.key === 'shop'
          ? able.map((x) => <div key={x.id}>{press(x, <><strong>{x.title}</strong><ChevronRight size={16} /></>, 'sfl-line sfl-line--head')}<Grow items={x.products}>{(list) => list.map((p) => <div key={p.id} className="sfl-line">{pic(p)}{style ? words(p, { at: x.products.indexOf(p) }) : <><strong>{p.title}{showDescription && p.description && <small>{p.description}</small>}</strong>{priced(p)}</>}</div>)}</Grow></div>)
          : able.map((x) => press(x, style ? <>{words(x, { sub: need && need.key !== 'hours' ? need.says(x) : x.address })}<ChevronRight size={16} /></> : <><strong>{x.title}<small>{need ? need.says(x) : x.address}</small></strong><ChevronRight size={16} /></>, 'sfl-line'))}</section>
      </>;
    },
    finder: () => <section className="sfl-pad sfl-wash sfl-fill"><h3>{title}</h3>{tabs}
      {inChosen.map((x) => <div key={x.id} className="sfl-branch">{style ? words(x, { as: 'strong' }) : <><strong>{x.title}</strong>{about(x)}</>}{cta(x, style ? 'Station details' : x.price === '—' ? 'Hours not set' : x.price)}</div>)}
    </section>,
  };

  // ── The header of a page built from components ────────────────────────────
  const eat = category === 'FOOD_BEVERAGE';
  const find = () => {
    setLeads('');
    setSearch('');
    setGroup('');
    setFinding(Boolean(open) || !finding);
    left.current = { scroll: 0, id: null };
    setOpenId(null);
    if (screen.current) screen.current.scrollTop = 0;
  };
  const header = parts && <ComponentHeader sections={sections} components={parts} name={name} branch={studioBranch(parts.header, content?.stations)} eat={eat}
    finding={finding && !open} onSearch={find} onCart={() => setLeads('Customers open their cart from here.')} />;

  // These templates put the business name in their own opening artwork.
  // Keep a fallback for detail pages and when there is no artwork to render.
  const namesStore = !parts && layout && !open && items.length > 0
    && state !== 'loading' && state !== 'failed'
    && ['lookbook', 'dishbook', 'retreat', 'tasting'].includes(template);

  const page = () => {
    if (state === 'loading') return <div className="sfl-pad sfl-wait" role="status" aria-label="Loading your content"><i /><i /><i /></div>;
    if (state === 'failed') return <p className="sfl-pad">Your content could not be loaded, so this layout cannot be shown.</p>;
    if (!layout && !parts) return <p className="sfl-pad">This portal does not know the saved layout. Choose another to preview it.</p>;
    if(parts && previewPage !== 'store' && items.length){
      const item=items.find(x=>x.id===sampleId) || items[0];
      const forms=sections?.forms || {};
      return <div className="sfl-pad sfc-sample" data-page={previewPage} data-style={forms[previewPage]}>
        <label>Preview item<select value={item.id} onChange={e=>setSampleId(e.target.value)}>
          {items.map(x=><option key={x.id} value={x.id}>{x.title}</option>)}
        </select></label>
        <p className="sfl-meta">Preview only. No order or payment is created.</p>
        {previewPage==='detail' && <Opened titleStyle={forms.detail} item={item} figure={cost(item)} pic={photo} detail={detail} showDescription={showDescription} next={vertical.next}/>}
        {previewPage==='discovery' && <div className="sfc-sample-tile">
          {photo(item,'sfc-sample-photo')}<strong>{item.title}</strong><span>{name}</span><b>{cost(item)}</b>
        </div>}
        {['basket','checkout'].includes(previewPage) && <>
          <h3>{previewPage==='basket'?'Basket':'Review order'}</h3>
          <div className="sfc-sample-line" data-basket={forms.basket}>{photo(item)}
            <div><b>{item.title}</b><p>{item.note || 'Quantity 1'}</p>{held(cost(item))}</div>
          </div>
          {previewPage==='checkout' && <><p>Delivery, options and final total are confirmed in the app.</p>
            <div className="sfc-sample-footer"><strong>Place order</strong></div></>}
        </>}
        {previewPage==='receipt' && <div className="sfc-sample-slip">
          {forms.receipt==='note' && <h3>Thank you from {name}</h3>}
          {forms.receipt==='ticket' && <><strong>{name}</strong><hr/></>}
          <h3>Order saved, not paid</h3>
          <p>1 item from {name}</p><p>{item.title}</p>
          <small>Payment status comes from the order.</small>
        </div>}
      </div>;
    }
    if (open) return <Opened titleStyle={sections?.forms?.detail} item={open} figure={cost(open)} back={parts ? 'your storefront' : layout.title} onBack={() => setOpenId(null)} pic={photo} detail={detail} showDescription={showDescription} next={vertical.next} />;
    if (!items.length) return <div className="sfl-pad sfl-none"><Icon size={30} strokeWidth={1.5} /><p>{vertical.empty}</p></div>;
    if (parts) return <ComponentStore name={name} fronts={fronts} sections={sections} components={parts} items={items} title={heading.trim()} eat={eat} group={group} onGroup={setGroup} search={finding ? search : null} onSearch={setSearch}
      showDescription={showDescription} press={press} photo={photo} cost={(x) => held(cost(x))} drawn={drawn} screen={screen} Grow={Grow} />;
    if (isPumpLayout(template)) return <PumpPreview template={template} title={title} stations={items} showAddress={showDescription} />;
    return LAYOUT[template]();
  };

  return (
    <div ref={screen} className="sfl-phone" data-testid="layout-preview" data-template={template} data-media={media} data-density={density} data-heading={style?.heading} data-photo={parts ? (styling?.photo === 'whole' ? 'whole' : undefined) : style?.photo} data-body={parts && sections?.paper ? (contrastingInk(sections.paper) === '#ffffff' ? 'midnight' : 'paper') : parts?.body} role="region" aria-label={`${(!parts && layout?.title) || 'Storefront'} preview`} tabIndex={0}
      style={{ '--tone': colours.tone, '--wash': colours.wash, '--ratio': RATIO[media], ...(parts ? { '--pick': sections?.accent ? lightAccent(sections.accent) : accentColour(presentation.palette, business, category), '--page': sections?.paper || undefined } : {}) }}>
      {previewPage === 'store' && header}
      <div key={`${template}:${openId || ''}`} className="sfl-page" style={{ animationDuration: `${duration}ms` }}>
        {!(previewPage === 'store' && header) && !namesStore && (
          <div className="sfl-top">
            <span>{logo ? <img src={logo} alt="" /> : <i>{name.trim()[0]?.toUpperCase()}</i>}<b>{name}</b></span>
            <span className="sfl-tag">{vertical.word}</span>
          </div>
        )}
        {page()}
      </div>
      {parts && <Leads words={leads} onClose={() => setLeads('')} />}
    </div>
  );
}

/** An item opened from any layout: what its Detail settings let the customer inspect. */
function Opened({ titleStyle, item, figure, back, onBack, pic, detail, showDescription, next }) {
  const more = detail?.showGallery === false ? [] : item.images.slice(1, 5).map(safeImageUrl).filter(Boolean);
  return (
    <div className="sfl-pad sfl-opened" data-title-style={titleStyle}>
      {onBack && <button type="button" data-back className="sfl-back" onClick={onBack}><ArrowLeft size={18} /> Back to {back}</button>}
      {detail?.showGallery !== false && pic(item, 'sfl-media')}
      {more.length > 0 && <div className="sfl-thumbs">{more.map((src) => <img key={src} className="sfl-pic" src={src} alt="" />)}</div>}
      {(item.group || item.note) && <span className="sfl-tag">{[item.group, item.note].filter(Boolean).join(' · ')}</span>}
      <h3 className="sfl-serif">{item.title}</h3>
      {showDescription && item.description && <p>{item.description}</p>}
      <p className="sfl-figure">{figure}</p>
      {detail?.showSpecifications !== false && item.facts.length > 0 && <dl>{item.facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
      <p className="sfl-meta">{next}</p>
    </div>
  );
}

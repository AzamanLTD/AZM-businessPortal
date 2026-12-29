// A storefront drawn from its parts, inside the preview phone, as the app's
// component_store.dart draws it and with the business's own items, sections
// and prices. Nothing here is a sample: a section, a photo or a branch the
// business does not have is left out.
import { safeImageUrl } from '@/lib/safeUrl';
import { baseSections, contrastingInk, Lettering, stickerUrl } from './SectionControls';
import { Fragment, useEffect } from 'react';
import { ArrowRight, ChevronRight, Search, ShoppingBag, Store, UtensilsCrossed, X } from '@/components/icons';
import { COMPONENTS, validActionCorners } from '@/lib/storefrontComponents';
import SwipeBanner, { SWIPE_FORMS, swipeGroups } from './SwipeBanner';
import './components.css';

/** The store's name beside its buttons. */
export function ComponentHeader({ sections, components, name, branch, eat, finding, onSearch, onCart }) {
  const { header, icons, type } = components;
  const button = (key, Icon, label, act, more) => (
    <button type="button" className="sfc-icon" data-icon={key} aria-label={label} onClick={act} {...more}><span style={sections?.iconFill ? { background: sections.iconFill, color: contrastingInk(sections.iconFill) } : undefined}><Icon size={21} strokeWidth={icons === 'solid' ? 2.6 : 1.6} /></span></button>
  );
  const search = button('search', finding ? X : Search, finding ? 'Close search' : 'Search products', onSearch, { 'aria-expanded': finding });
  const centred = header === 'centered';
  const { navigation, masthead } = sections?.forms || {};
  const separate = navigation === 'strip' || navigation === 'dock';
  return (
    <header className="sfc-head" data-nav={navigation} data-masthead={masthead} data-header={header} data-icons={icons}>
      {centred && !separate && search}
      <span className="sfc-name"><b data-type={centred ? type : undefined}>{name}</b>{header === 'split' && <small>{branch || (eat ? 'Menu' : 'Shop')}</small>}</span>
      {separate ? <div className="sfc-actions">{search}
        <button type="button" onClick={onSearch}>{finding ? 'Close search' : 'Search products'}</button>
        {button('bag', ShoppingBag, 'Open cart', onCart)}</div> : <>{!centred && search}
      {button('bag', ShoppingBag, 'Open cart', onCart)}</>}
    </header>
  );
}

/**
 * @param {object} props
 * @param {string} props.title        the merchant's own heading; empty names the first item
 * @param {string|null} props.search  what is searched for, or null while the search is closed
 * @param {Function} props.press      LayoutPreview's own: a piece that opens its item
 * @param {{ current: object }} props.fronts  the item in front of each swipe banner, kept the same way
 * @param {{ current: string }} props.drawn  the parts last drawn, kept while an item is open
 */
export default function ComponentStore({ name, fronts, components, sections, items, title, eat, group, onGroup, search, onSearch, showDescription, press, photo, cost, drawn, screen, Grow }) {
  const { banner, edge, type, categories, cards: layout, action } = components;
  const form = sections?.forms?.card || 'classic';
  const swipe = SWIPE_FORMS.includes(form);
  // An item alone on a swipe banner has nothing to swipe to: it is the layout's own card.
  const cards = form === 'classic' || swipe ? layout : form === 'alternating' ? 'rows' : 'grid';
  // A changed part is brought into view.
  const { flow, price: position, blocks } = sections || baseSections;
  const parts = JSON.stringify(components);
  useEffect(() => {
    const was = drawn.current && JSON.parse(drawn.current);
    drawn.current = parts;
    const el = screen.current;
    const changed = was ? COMPONENTS.filter(({ field }) => was[field] !== components[field]) : [];
    if (!el || !changed.length) return;
    const target = changed.length === 1 ? el.querySelector(`[data-part="${changed[0].at}"]`) : null;
    el.scrollTop = target ? el.scrollTop + target.getBoundingClientRect().top - el.getBoundingClientRect().top - 12 : 0;
  }, [parts]);

  // A dish outside every section is only under All; a product then has its own category.
  const sectionOf = (x) => (eat && x.kind !== x.group ? '' : x.kind);
  const groups = [...new Set(items.map(sectionOf))].filter(Boolean);
  const current = groups.includes(group) ? group : '';
  const wanted = (search || '').trim().toLowerCase();
  const shown = items.filter((x) => (!current || sectionOf(x) === current) && x.title.toLowerCase().includes(wanted));
  const first = items[0];

  const heroForm = sections?.forms?.hero;
  const rail = ['stories','pair'].includes(heroForm);
  const hero = () => rail ? <div className="sfc-stories" data-hero={heroForm}>
    {items.slice(0,heroForm === 'pair' ? 2 : 8).map(x => press(x,<>{photo(x,'sfc-story-image')}<b>{x.title}</b></>,'sfc-story'))}
  </div> : press(first, <>
    {banner !== 'collage' && photo(first, 'sfc-back')}
    <span className="sfc-words">
      <strong data-type={type}>{title || first.title}</strong>
      <span className="sfc-go">{eat ? 'View dish' : 'View item'} <ArrowRight size={16} /></span>
    </span>
    {/* The item the banner opens lies on top of the next two. */}
    {banner === 'collage' && <span className="sfc-stack">{items.slice(0, 3).map((x) => <i key={x.id}>{photo(x)}</i>)}</span>}
  </>, 'sfc-banner');

  const Everything = eat ? UtensilsCrossed : Store;
  const layer = (a, item, key) => <span key={key} style={{ left: a.x + '%', top: a.y + '%', width: a.size + '%',
    opacity: a.opacity / 100, filter: 'blur(' + a.blur + 'px)', transform: 'translate(-50%, -50%) rotate(' + (a.rotation || 0) + 'deg)' }}>
    {a.image ? <img alt="" style={{objectFit:'cover'}} src={safeImageUrl(a.image)} /> : a.text != null ? <Lettering art={a} /> : a.sticker ? <img src={stickerUrl(a.sticker)} alt="" /> : photo(item)}
  </span>;
  const categoryImage = (name, sample) => {
    const art = sections?.categoryArt?.find(a => a.name === name);
    const item = art && items.find(x => x.id === art.productId);
    if (!art || (!item && !art.sticker && !art.image)) return photo(sample);
    return <span className="sfc-art sfc-category-art" style={{ background: art.fill }}>{layer(art, item, name)}</span>;
  };
  const category = (key, name, sample) => (
    <button key={key} type="button" aria-pressed={key === current} onClick={() => onGroup(key)}>
      {(flow === 'capsules' || (flow !== 'text' && categories !== 'chips')) && <span className="sfc-thumb">{sample ? categoryImage(key, sample) : <Everything size={26} />}</span>}<span>{name}</span>
    </button>
  );

  const caloriesOf = (x) => eat && sections?.calories && x.facts?.find(f => f[0] === 'Calories')?.[1];
  const card = (x) => {
    const calories = caloriesOf(x);
    const price = <span className="sfc-price">{cost(x)}</span>;
    return press(x, <>
      {photo(x, 'sfc-photo')}
      <span className="sfc-info">
        {position === 'ticket' && <span className="sfc-ticket">{price}</span>}
        {position === 'above' && price}
        <b>{x.title}</b>
        {calories && <small>{calories}</small>}
        {showDescription && x.description && <small className="sfc-about">{x.description}</small>}
        {x.note && <small>{x.note}</small>}
        {action === 'bar' && position === 'below' ? <span className="sfc-act sfc-act--bar">{price}<ChevronRight size={20} /></span>
          : <span className="sfc-buy">{position === 'below' && price}<span className={`sfc-act sfc-act--${action === 'bar' ? 'circle' : action}`}>{action === 'pill' ? 'View' : <ChevronRight size={20} />}</span></span>}
      </span>
    </>, 'sfc-card');
  };

  const corners = sections?.forms?.corners;
  const list = (some, look = form) => <div key={some[0].id} className="sfc-cards" data-form={look} data-cards={cards} data-frame={sections?.frame} data-corners={validActionCorners(corners) ? corners : undefined}>{some.map(card)}</div>;
  const banners = (some) => swipeGroups(some).map((of) => (of.length === 1 ? list(of, 'classic')
    : <SwipeBanner key={of.map((x) => x.id).join(' ')} form={form} items={of} name={name} type={type} frame={sections?.frame} fronts={fronts} press={press} photo={photo} cost={cost} calories={caloriesOf} />));

  const feature = b => {
    const item = items.find(x => x.id === b.productId);
    if (!item || search !== null) return null;
    return press(item, <span className="sfc-feature-body" data-composition={b.composition} style={{ background: b.fill, color: contrastingInk(b.fill) }}>
      <span><strong data-type={type}>{item.title}</strong>{item.note || cost(item)}</span>
      <span className="sfc-art">{layer(b, item, 'base')}{b.layers?.map((a, i) => layer(a, item, i))}</span>
    </span>, 'sfc-feature');
  };

  return (
    <div className="sfc" data-banner={banner} data-edge={edge}>
      {search !== null && <label className="sfc-find"><input type="search" autoFocus value={search} onChange={(e) => onSearch(e.target.value)} placeholder="Search products" aria-label="Search products" /></label>}
      {blocks.map(b => <Fragment key={b.id}>
        {b.kind === 'feature' && feature(b)}
        {b.kind === 'banner' && search === null && (rail || banner !== 'none') && hero()}
         {b.kind === 'categories' && groups.length > 0 && <div className="sfc-cats" data-flow={flow} data-part="categories" data-categories={flow === 'capsules' ? 'capsules' : categories} role="group" aria-label="Categories">
          {category('', 'All')}{groups.map((g) => category(g, g, items.find((x) => sectionOf(x) === g)))}
        </div>}
        {b.kind === 'products' && <section data-part="cards">
          <h3 className="sfc-title" data-type={type}>{current || (wanted ? 'Search results' : eat ? 'Menu' : 'The collection')}</h3>
          {shown.length ? <Grow key={`${current}:${wanted}`} items={shown}>{(some) => (swipe ? banners(some) : list(some))}</Grow>
            : <p className="sfc-nothing" role="status">No matching items</p>}
        </section>}
      </Fragment>)}
    </div>
  );
}

/** Where a header button leads, for the one that leaves this page. */
export const Leads = ({ words, onClose }) => (
  <div className="sfc-leads" role="status">{words && <><span>{words}</span><button type="button" aria-label="Close message" onClick={onClose}><X size={16} /></button></>}</div>
);

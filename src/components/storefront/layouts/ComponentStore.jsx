// A storefront drawn from its parts, inside the preview phone, as the app's
// component_store.dart draws it and with the business's own items, sections
// and prices. Nothing here is a sample: a section, a photo or a branch the
// business does not have is left out.
import { useEffect } from 'react';
import { ArrowRight, ChevronRight, Search, ShoppingBag, Store, UtensilsCrossed, X } from '@/components/icons';
import { COMPONENTS } from '@/lib/storefrontComponents';
import './components.css';

/** The store's name beside its buttons. */
export function ComponentHeader({ components, name, branch, eat, finding, onSearch, onCart }) {
  const { header, icons, type } = components;
  const button = (key, Icon, label, act, more) => (
    <button type="button" className="sfc-icon" data-icon={key} aria-label={label} onClick={act} {...more}><span><Icon size={21} strokeWidth={icons === 'solid' ? 2.6 : 1.6} /></span></button>
  );
  const search = button('search', finding ? X : Search, finding ? 'Close search' : 'Search products', onSearch, { 'aria-expanded': finding });
  const centred = header === 'centered';
  return (
    <header className="sfc-head" data-header={header} data-icons={icons}>
      {centred && search}
      <span className="sfc-name"><b data-type={centred ? type : undefined}>{name}</b>{header === 'split' && <small>{branch || (eat ? 'Menu' : 'Shop')}</small>}</span>
      {!centred && search}
      {button('bag', ShoppingBag, 'Open cart', onCart)}
    </header>
  );
}

/**
 * @param {object} props
 * @param {string} props.title        the merchant's own heading; empty names the first item
 * @param {string|null} props.search  what is searched for, or null while the search is closed
 * @param {Function} props.press      LayoutPreview's own: a piece that opens its item
 * @param {{ current: string }} props.drawn  the parts last drawn, kept while an item is open
 */
export default function ComponentStore({ components, items, title, eat, group, onGroup, search, onSearch, showDescription, press, photo, cost, drawn, screen, Grow }) {
  const { banner, edge, type, categories, cards, action } = components;
  // A changed part is brought into view.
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

  const hero = () => press(first, <>
    {banner !== 'collage' && photo(first, 'sfc-back')}
    <span className="sfc-words">
      <strong data-type={type}>{title || first.title}</strong>
      <span className="sfc-go">{eat ? 'View dish' : 'View item'} <ArrowRight size={16} /></span>
    </span>
    {/* The item the banner opens lies on top of the next two. */}
    {banner === 'collage' && <span className="sfc-stack">{items.slice(0, 3).map((x) => <i key={x.id}>{photo(x)}</i>)}</span>}
  </>, 'sfc-banner');

  const Everything = eat ? UtensilsCrossed : Store;
  const category = (key, name, sample) => (
    <button key={key} type="button" aria-pressed={key === current} onClick={() => onGroup(key)}>
      {categories !== 'chips' && <span className="sfc-thumb">{sample ? photo(sample) : <Everything size={26} />}</span>}<span>{name}</span>
    </button>
  );

  const card = (x) => {
    const price = <span className="sfc-price">{cost(x)}</span>;
    return press(x, <>
      {photo(x, 'sfc-photo')}
      <span className="sfc-info">
        <b>{x.title}</b>
        {showDescription && x.description && <small className="sfc-about">{x.description}</small>}
        {x.note && <small>{x.note}</small>}
        {action === 'bar' ? <span className="sfc-act sfc-act--bar">{price}<ChevronRight size={20} /></span>
          : <span className="sfc-buy">{price}<span className={`sfc-act sfc-act--${action}`}>{action === 'pill' ? 'View' : <ChevronRight size={20} />}</span></span>}
      </span>
    </>, 'sfc-card');
  };

  return (
    <div className="sfc" data-banner={banner} data-edge={edge}>
      {search !== null ? <label className="sfc-find"><input type="search" autoFocus value={search} onChange={(e) => onSearch(e.target.value)} placeholder="Search products" aria-label="Search products" /></label>
        : banner !== 'none' && hero()}
      {groups.length > 0 && <div className="sfc-cats" data-part="categories" data-categories={categories} role="group" aria-label="Categories">
        {category('', 'All')}{groups.map((g) => category(g, g, items.find((x) => sectionOf(x) === g)))}
      </div>}
      <section data-part="cards">
        <h3 className="sfc-title" data-type={type}>{current || (wanted ? 'Search results' : eat ? 'Menu' : 'The collection')}</h3>
        {shown.length ? <Grow key={`${current}:${wanted}`} items={shown}>{(list) => <div className="sfc-cards" data-cards={cards}>{list.map(card)}</div>}</Grow>
          : <p className="sfc-nothing" role="status">No matching items</p>}
      </section>
    </div>
  );
}

/** Where a header button leads, for the one that leaves this page. */
export const Leads = ({ words, onClose }) => (
  <div className="sfc-leads" role="status">{words && <><span>{words}</span><button type="button" aria-label="Close message" onClick={onClose}><X size={16} /></button></>}</div>
);
